import asyncio
import uuid
import random
from datetime import datetime, timezone, timedelta

from .database import save_detection, get_stats

async def inject_mock_data_if_empty():
    try:
        stats = await get_stats()
        if stats["total"] > 0:
            return  # db already has data
            
        print("Injecting complex RTO telemetry data and populating database...")
        
        # Real statistics for top vehicle registrations in major cities
        city_data = [
            {"state": "DL", "city": "Delhi", "weight": 0.30},
            {"state": "KA", "city": "Bengaluru", "weight": 0.20},
            {"state": "MH", "city": "Mumbai", "weight": 0.15},
            {"state": "MH", "city": "Pune", "weight": 0.12},
            {"state": "TN", "city": "Chennai", "weight": 0.08},
            {"state": "TS", "city": "Hyderabad", "weight": 0.08},
            {"state": "GJ", "city": "Ahmedabad", "weight": 0.07},
        ]
        
        makes = ["Maruti Suzuki", "Hyundai", "Tata Motors", "Mahindra", "Honda", "Toyota", "Kia", "MG"]
        colors = ["White", "Silver", "Grey", "Black", "Red", "Blue"]
        types = ["Sedan", "SUV", "Hatchback", "MUV"]

        dummy_b64 = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=="
        
        for i in range(450):
            uid = str(uuid.uuid4())[:8]
            
            # Weighted random choice for city
            rand_val = random.random()
            cumulative = 0
            selected_city = city_data[0]
            for c in city_data:
                cumulative += c["weight"]
                if rand_val <= cumulative:
                    selected_city = c
                    break
                    
            state = selected_city["state"]
            city = selected_city["city"]
            
            # Determine prefix codes based on actual real-world RTO mapping
            city_code = "01"
            if city == "Delhi": city_code = f"0{random.randint(1,9)}"
            elif city == "Bengaluru": city_code = f"0{random.randint(1,5)}"
            elif city == "Mumbai": city_code = f"0{random.randint(1,3)}"
            elif city == "Pune": city_code = "12"
            elif city == "Chennai": city_code = f"0{random.randint(1,9)}"
            
            plate = f"{state}{city_code}{random.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ')}{random.randint(1000,9999)}"
            make = random.choice(makes)
            
            # 15% probability of being assigned a parking spot automatically (since our parking only has 32 spots)
            assigned_spot = None
            if random.random() < 0.15:
                # Randomly assign a spot for the mock history audit logic
                z = random.choice(['A','B','C','D'])
                n = random.randint(1,8)
                assigned_spot = f"{z}{n}"
            
            await save_detection(
                uuid=uid,
                plate_text=plate,
                confidence=random.uniform(0.85, 0.99),
                source="cctv:node_beta",
                total_ms=random.uniform(30.0, 150.0),
                crop_image=dummy_b64,
                state=state,
                city=city,
                series_age=f"{random.randint(1, 15)} Years",
                owner=f"Citizen ID_{random.randint(1000,9999)}",
                make=make,
                speed=random.uniform(40, 110) if random.random() > 0.6 else 0.0,
                environment="Daylight" if random.random() > 0.3 else "Night Scan",
                camera_id=f"CAM-0{random.randint(1,6)}",
                vehicle_type=random.choice(types),
                vehicle_color=random.choice(colors),
                assigned_spot=assigned_spot
            )
            
        print("450 realistic detection records processed and injected successfully.")
    except Exception as e:
        print(f"Failed to inject mock data: {e}")
