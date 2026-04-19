from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
import time
import asyncio
import random
import math
import json
import re
from pathlib import Path

ZONES = ['A', 'B', 'C', 'D']
PRIORITY_ZONE = 'A'
VIP_PREFIXES = ['VIP', 'GOV', 'POL', 'ADM']
BLOCKLIST_PLATES = {'BLACK9999', 'STOLEN1234'}
ENTRY_NODE = {"x": 40, "y": 40}
GRID_ORIGIN = {"x": 140, "y": 120}
GRID_X_STEP = 90
GRID_Y_STEP = 95
spots = []

for i in range(32):
    row_idx = i // 8
    col_idx = i % 8
    zone = ZONES[row_idx]
    id_num = col_idx + 1
    spots.append({
        "id": i + 1,
        "spotId": f"{zone}{id_num}",
        "zone": f"Zone {zone}",
        "occupied": random.random() > 0.6,
        "reserved": False,
        "evCharging": random.random() > 0.8,
        "handicap": random.random() > 0.9,
        "shaded": random.random() > 0.7,
        "ecoScore": random.randint(0, 100),
        # Deterministic coordinates so route mapping and shortest-path previews are consistent.
        "x": GRID_ORIGIN["x"] + (col_idx * GRID_X_STEP),
        "y": GRID_ORIGIN["y"] + (row_idx * GRID_Y_STEP),
    })

reservations = []
rto_registrations = []
_simulation_task = None

try:
    _root = Path(__file__).resolve().parent.parent
    _rto_file = _root / "data" / "rto_codes.json"
    RTO_CODES = json.loads(_rto_file.read_text(encoding="utf-8"))
except Exception:
    RTO_CODES = {}

def compute_statistics():
    return {
        "total": len(spots),
        "free": len([s for s in spots if not s["occupied"] and not s["reserved"]]),
        "occupied": len([s for s in spots if s["occupied"]]),
        "reserved": len([s for s in spots if s["reserved"]])
    }

class ReserveRequest(BaseModel):
    spotId: str
    vehicleNumber: str


class AutoReserveRequest(BaseModel):
    vehicleNumber: str
    preferEco: bool = False
    applyPolicy: bool = True


class PolicyCheckRequest(BaseModel):
    vehicleNumber: str


class PrebookRequest(BaseModel):
    vehicleNumber: str
    etaMinutes: int = Field(default=30, ge=5, le=360)
    preferEco: bool = True
    applyPolicy: bool = True


class RtoRegistrationRequest(BaseModel):
    vehicleNumber: str
    ownerName: Optional[str] = None
    notes: Optional[str] = None


def evaluate_vehicle_policy(plate_text: str):
    normalized = plate_text.strip().upper()
    if normalized in BLOCKLIST_PLATES:
        return {
            "vehicleNumber": normalized,
            "decision": "deny",
            "reason": "Vehicle appears in blocklist",
            "priorityZone": None,
            "preferEco": False,
        }

    if any(normalized.startswith(prefix) for prefix in VIP_PREFIXES):
        return {
            "vehicleNumber": normalized,
            "decision": "allow-priority",
            "reason": "VIP/Governance profile detected",
            "priorityZone": PRIORITY_ZONE,
            "preferEco": False,
        }

    return {
        "vehicleNumber": normalized,
        "decision": "allow-standard",
        "reason": "Standard policy",
        "priorityZone": None,
        "preferEco": True,
    }


def normalize_vehicle_number(raw: str) -> str:
    return ''.join(ch for ch in (raw or '').upper() if ch.isalnum())


def extract_rto_info(vehicle_number: str):
    normalized = normalize_vehicle_number(vehicle_number)
    match = re.match(r"^([A-Z]{2})([0-9]{2})", normalized)
    if not match:
        return {
            "vehicleNumber": normalized,
            "stateCode": None,
            "rtoCode": None,
            "stateKnown": False,
            "rtoKnown": False,
            "location": None,
        }

    state_code, rto_code = match.group(1), match.group(2)
    state_map = RTO_CODES.get(state_code, {})
    location = state_map.get(rto_code)

    return {
        "vehicleNumber": normalized,
        "stateCode": state_code,
        "rtoCode": rto_code,
        "stateKnown": bool(state_map),
        "rtoKnown": bool(location),
        "location": location,
    }


def find_existing_reservation(normalized_plate: str):
    return next((r for r in reservations if r["vehicleNumber"] == normalized_plate), None)


def list_free_spots():
    return [s for s in spots if not s["occupied"] and not s["reserved"]]


def distance_from_entry(spot):
    dx = spot.get("x", 0) - ENTRY_NODE["x"]
    dy = spot.get("y", 0) - ENTRY_NODE["y"]
    return math.sqrt((dx * dx) + (dy * dy))


def estimate_walk_minutes(distance_m: float):
    # Approx 80m per minute walking speed.
    return max(1, int(round(distance_m / 80)))


def build_path_points(spot):
    return [
        {"x": ENTRY_NODE["x"], "y": ENTRY_NODE["y"]},
        {"x": spot.get("x", ENTRY_NODE["x"]), "y": ENTRY_NODE["y"]},
        {"x": spot.get("x", ENTRY_NODE["x"]), "y": spot.get("y", ENTRY_NODE["y"])},
    ]


def choose_best_spot(candidates, prefer_eco: bool = True):
    if not candidates:
        return None

    def score(spot):
        distance_score = distance_from_entry(spot)
        eco_score = spot.get("ecoScore", 0)
        if prefer_eco:
            return (distance_score * 0.7) - (eco_score * 0.3)
        return distance_score

    return min(candidates, key=score)


def create_reservation_record(candidate, normalized_plate: str, source: str, eta_minutes: Optional[int] = None):
    candidate["reserved"] = True

    now_ms = int(time.time() * 1000)
    route_distance = round(distance_from_entry(candidate), 1)
    reservation = {
        "reservationId": str(uuid.uuid4()),
        "spotId": candidate["spotId"],
        "vehicleNumber": normalized_plate,
        "source": source,
        "createdAt": now_ms,
        "expiryTime": now_ms + 2 * 60 * 60 * 1000,
        "routeMeters": route_distance,
        "estimatedWalkMinutes": estimate_walk_minutes(route_distance),
        "entryNode": ENTRY_NODE,
        "targetNode": {"x": candidate.get("x", 0), "y": candidate.get("y", 0)},
        "pathPoints": build_path_points(candidate),
    }

    if eta_minutes is not None:
        reservation["etaMinutes"] = eta_minutes
        reservation["arrivalWindowStart"] = now_ms + (eta_minutes * 60 * 1000)

    reservations.append(reservation)
    return reservation


def reserve_best_spot_for_vehicle(normalized_plate: str, source: str, prefer_eco: bool = True, apply_policy: bool = True, eta_minutes: Optional[int] = None):
    policy = evaluate_vehicle_policy(normalized_plate) if apply_policy else {
        "decision": "allow-standard",
        "priorityZone": None,
        "preferEco": prefer_eco,
    }

    if policy["decision"] == "deny":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail=policy["reason"])

    existing = find_existing_reservation(normalized_plate)
    if existing:
        return existing

    free = list_free_spots()
    if not free:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="No free spots")

    if policy.get("priorityZone"):
        zone_free = [s for s in free if s["spotId"].startswith(policy["priorityZone"])]
        if zone_free:
            free = zone_free

    effective_prefer_eco = prefer_eco if policy["decision"] == "allow-standard" else policy.get("preferEco", False)
    candidate = choose_best_spot(free, prefer_eco=effective_prefer_eco)
    source_name = source if policy["decision"] != "allow-priority" else f"{source}-vip"
    return create_reservation_record(candidate, normalized_plate, source=source_name, eta_minutes=eta_minutes)


def reserve_for_anpr(plate_text: str):
    normalized_plate = normalize_vehicle_number(plate_text)
    if len(normalized_plate) < 4:
        return None

    try:
        reservation = reserve_best_spot_for_vehicle(
            normalized_plate,
            source="anpr-auto",
            prefer_eco=False,
            apply_policy=True,
            eta_minutes=None,
        )
        return reservation.get("spotId")
    except Exception:
        return None

def setup_parking_routes(app):
    @app.get("/api/driver/spots", tags=["Parking"])
    def get_spots():
        return spots

    @app.get("/api/driver/statistics", tags=["Parking"])
    def get_stats():
        return compute_statistics()

    @app.get("/api/driver/reservations/{vehicle}", tags=["Parking"])
    def get_reservation(vehicle: str):
        normalized = normalize_vehicle_number(vehicle)
        for r in reservations:
            if r["vehicleNumber"] == normalized:
                return r
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="No reservation")

    @app.get("/api/driver/reservations", tags=["Parking"])
    def get_all_reservations():
        return [r for r in reservations if len(normalize_vehicle_number(r.get("vehicleNumber", ""))) >= 4]

    @app.get("/api/driver/rules", tags=["Parking"])
    def get_policy_rules():
        return {
            "priorityZone": PRIORITY_ZONE,
            "vipPrefixes": VIP_PREFIXES,
            "blocklist": sorted(BLOCKLIST_PLATES),
        }

    @app.post("/api/driver/rules/evaluate", tags=["Parking"])
    def evaluate_rules(req: PolicyCheckRequest):
        return evaluate_vehicle_policy(req.vehicleNumber)

    @app.post("/api/driver/reserve", tags=["Parking"])
    def create_reservation(req: ReserveRequest):
        normalized_plate = normalize_vehicle_number(req.vehicleNumber)
        if len(normalized_plate) < 4:
            from fastapi import HTTPException
            raise HTTPException(status_code=422, detail="Enter a valid vehicle number")

        spot = next((s for s in spots if s["spotId"] == req.spotId), None)
        if not spot or spot["occupied"] or spot["reserved"]:
            from fastapi import HTTPException
            raise HTTPException(status_code=409, detail="Spot unavailable")
            
        existing = find_existing_reservation(normalized_plate)
        if existing:
            from fastapi import HTTPException
            raise HTTPException(status_code=409, detail="Vehicle already has a reservation")

        return create_reservation_record(spot, normalized_plate, source="manual")

    @app.post("/api/driver/reserve/auto", tags=["Parking"])
    def create_auto_reservation(req: AutoReserveRequest):
        normalized_plate = normalize_vehicle_number(req.vehicleNumber)
        if len(normalized_plate) < 4:
            from fastapi import HTTPException
            raise HTTPException(status_code=422, detail="Enter a valid vehicle number")

        return reserve_best_spot_for_vehicle(
            normalized_plate,
            source="smart-auto",
            prefer_eco=req.preferEco,
            apply_policy=req.applyPolicy,
            eta_minutes=None,
        )

    @app.post("/api/driver/reserve/prebook", tags=["Parking"])
    def prebook_reservation(req: PrebookRequest):
        normalized_plate = normalize_vehicle_number(req.vehicleNumber)
        if len(normalized_plate) < 4:
            from fastapi import HTTPException
            raise HTTPException(status_code=422, detail="Enter a valid vehicle number")

        return reserve_best_spot_for_vehicle(
            normalized_plate,
            source="prebook",
            prefer_eco=req.preferEco,
            apply_policy=req.applyPolicy,
            eta_minutes=req.etaMinutes,
        )

    @app.delete("/api/driver/reservations/{reservation_id}", tags=["Parking"])
    def cancel_reservation(reservation_id: str):
        idx = next((i for i, r in enumerate(reservations) if r["reservationId"] == reservation_id), None)
        if idx is None:
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="Reservation not found")

        reservation = reservations.pop(idx)
        spot = next((s for s in spots if s["spotId"] == reservation["spotId"]), None)
        if spot:
            spot["reserved"] = False
        return {"status": "cancelled", "reservationId": reservation_id}

    @app.get("/api/driver/spots/nearest", tags=["Parking"])
    def get_nearest_spot():
        free = list_free_spots()
        if not free:
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="No free spots")
        return choose_best_spot(free, prefer_eco=False)

    @app.get("/api/driver/spots/eco", tags=["Parking"])
    def get_eco_spot():
        free = list_free_spots()
        if not free:
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="No eco spots")
        return choose_best_spot(free, prefer_eco=True)

    @app.post("/api/admin/spots/refresh", tags=["Parking"])
    def admin_refresh_spots():
        # No-op endpoint used by frontend to trigger a fresh pull cycle.
        return {
            "status": "ok",
            "statistics": compute_statistics(),
            "reservationCount": len(reservations)
        }

    @app.get("/api/admin/rto/lookup/{vehicle_number}", tags=["Parking"])
    def admin_rto_lookup(vehicle_number: str):
        info = extract_rto_info(vehicle_number)
        return {
            "vehicleNumber": info["vehicleNumber"],
            "state": info.get("stateCode"),
            "rto": info.get("rtoCode"),
            "location": info.get("location"),
            "found": info.get("rtoKnown", False)
        }

    @app.get("/api/admin/rto/registrations", tags=["Parking"])
    def admin_get_rto_registrations():
        return rto_registrations

    @app.post("/api/admin/rto/registrations", tags=["Parking"])
    def admin_create_rto_registration(req: RtoRegistrationRequest):
        normalized_plate = normalize_vehicle_number(req.vehicleNumber)
        if len(normalized_plate) < 4:
            from fastapi import HTTPException
            raise HTTPException(status_code=422, detail="Enter a valid vehicle number")

        rto_info = extract_rto_info(normalized_plate)
        if not rto_info.get("stateCode"):
            from fastapi import HTTPException
            raise HTTPException(status_code=422, detail="Unable to parse state/RTO code from vehicle number")

        existing = next((r for r in rto_registrations if r["vehicleNumber"] == normalized_plate), None)
        now_ms = int(time.time() * 1000)
        payload = {
            "id": existing["id"] if existing else str(uuid.uuid4()),
            "vehicleNumber": normalized_plate,
            "stateCode": rto_info["stateCode"],
            "rtoCode": rto_info["rtoCode"],
            "location": rto_info.get("location"),
            "ownerName": (req.ownerName or "").strip() or None,
            "notes": (req.notes or "").strip() or None,
            "updatedAt": now_ms,
        }

        if existing:
            idx = rto_registrations.index(existing)
            rto_registrations[idx] = payload
        else:
            payload["createdAt"] = now_ms
            rto_registrations.append(payload)

        return payload

    # Periodic background task to simulate real-time changes
    async def update_occupancy():
        while True:
            for s in spots:
                if not s["reserved"]:
                    roll = random.random()
                    if not s["occupied"] and roll > 0.95:
                        s["occupied"] = True
                    if s["occupied"] and roll < 0.05:
                        s["occupied"] = False
            await asyncio.sleep(5)
            
    import asyncio
    @app.on_event("startup")
    async def start_parking_simulation():
        global _simulation_task
        _simulation_task = asyncio.create_task(update_occupancy())
