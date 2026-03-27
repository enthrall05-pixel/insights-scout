# ╔══════════════════╗
# ║  Created by G/C  ║
# ╚══════════════════╝
import os
import json
import stripe
import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from supabase import create_client

app = FastAPI(title="Insights + Scout API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

STRIPE_KEY      = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK  = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
STRIPE_PRICE_ID = os.environ.get("STRIPE_PRICE_ID", "price_1TFiz5EsXD6vSEDHw6uiTjz5")
SUPABASE_URL    = os.environ.get("SUPABASE_URL", "")
SUPABASE_KEY    = os.environ.get("SUPABASE_KEY", "")
DOMAIN          = os.environ.get("DOMAIN", "http://localhost:8086")
LLM_URL         = os.environ.get("LLM_URL", "http://127.0.0.1:8001/v1/chat/completions")

stripe.api_key = STRIPE_KEY
sb = create_client(SUPABASE_URL, SUPABASE_KEY)

# ── LLM ────────────────────────────────────────────────────────────────────────
async def call_llm(prompt: str, max_tokens: int = 1200) -> str:
    payload = {
        "model": "local",
        "max_tokens": max_tokens,
        "temperature": 0.3,
        "messages": [{"role": "user", "content": prompt}],
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(LLM_URL, json=payload)
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()

# ── Helpers ─────────────────────────────────────────────────────────────────────
def get_or_create_user(device_id: str) -> dict:
    res = sb.table("is_users").select("*").eq("device_id", device_id).execute()
    if res.data:
        return res.data[0]
    sb.table("is_users").insert({"device_id": device_id}).execute()
    return {"device_id": device_id, "tier": "free", "stripe_customer": None}

def downgrade_by_customer(customer_id: str):
    sb.table("is_users").update({"tier": "free"}).eq("stripe_customer", customer_id).execute()

def extract_json(raw: str) -> dict:
    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
    start = raw.find("{")
    end   = raw.rfind("}") + 1
    return json.loads(raw[start:end])

# ── OSM tag mapping ─────────────────────────────────────────────────────────────
OSM_TAGS = {
    "restaurant": ("amenity", "restaurant"),
    "cafe": ("amenity", "cafe"),
    "coffee": ("amenity", "cafe"),
    "bar": ("amenity", "bar"),
    "pub": ("amenity", "pub"),
    "gym": ("leisure", "fitness_centre"),
    "fitness": ("leisure", "fitness_centre"),
    "salon": ("shop", "hairdresser"),
    "hairdresser": ("shop", "hairdresser"),
    "barber": ("shop", "hairdresser"),
    "barbershop": ("shop", "hairdresser"),
    "hotel": ("tourism", "hotel"),
    "dentist": ("amenity", "dentist"),
    "pharmacy": ("amenity", "pharmacy"),
    "bakery": ("shop", "bakery"),
    "grocery": ("shop", "supermarket"),
    "supermarket": ("shop", "supermarket"),
    "mechanic": ("shop", "car_repair"),
    "auto repair": ("shop", "car_repair"),
    "car repair": ("shop", "car_repair"),
    "pizza": ("amenity", "fast_food"),
    "fast food": ("amenity", "fast_food"),
    "nail": ("shop", "beauty"),
    "spa": ("shop", "beauty"),
    "beauty": ("shop", "beauty"),
    "clothing": ("shop", "clothes"),
    "bookstore": ("shop", "books"),
    "hardware": ("shop", "hardware"),
    "gas station": ("amenity", "fuel"),
    "fuel": ("amenity", "fuel"),
}

def get_osm_tag(business_type: str) -> tuple:
    bt = business_type.lower().strip()
    for key, val in OSM_TAGS.items():
        if key in bt:
            return val
    return ("amenity", "restaurant")

# ── Models ──────────────────────────────────────────────────────────────────────
class ScoutRequest(BaseModel):
    device_id: str
    business_name: str
    business_type: str
    location: str

class InsightsRequest(BaseModel):
    device_id: str
    business_name: str
    metrics_text: str

class CheckoutRequest(BaseModel):
    device_id: str

# ── Routes ──────────────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    return {"ok": True}

@app.get("/status")
async def status(device_id: str):
    user = get_or_create_user(device_id)
    return {"tier": user["tier"]}

@app.post("/scout")
async def scout(req: ScoutRequest):
    user = get_or_create_user(req.device_id)
    if user["tier"] != "pro":
        return JSONResponse(content={"upgrade": True})

    if not req.business_name.strip() or not req.business_type.strip() or not req.location.strip():
        return JSONResponse(status_code=400, content={"error": "Business name, type, and location are all required."})

    # Geocode
    try:
        async with httpx.AsyncClient(timeout=10.0, headers={"User-Agent": "InsightsScout/1.0 contact@plictor.com"}) as client:
            geo = await client.get(
                "https://nominatim.openstreetmap.org/search",
                params={"q": req.location, "format": "json", "limit": 1}
            )
            geo_data = geo.json()
            if not geo_data:
                return JSONResponse(status_code=400, content={"error": f"Could not find location: {req.location}. Try a city name or full address."})
            lat = float(geo_data[0]["lat"])
            lon = float(geo_data[0]["lon"])
            display_name = geo_data[0].get("display_name", req.location).split(",")[0]
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": f"Geocoding failed: {str(e)}"})

    # Query Overpass for nearby competitors
    osm_key, osm_val = get_osm_tag(req.business_type)
    overpass_query = f"""[out:json][timeout:20];
(
  node["{osm_key}"="{osm_val}"](around:3000,{lat},{lon});
  way["{osm_key}"="{osm_val}"](around:3000,{lat},{lon});
);
out center 30;"""

    competitors = []
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            ov = await client.post("https://overpass-api.de/api/interpreter", data=overpass_query)
            for el in ov.json().get("elements", []):
                tags = el.get("tags", {})
                name = tags.get("name", "")
                if not name or name.lower() == req.business_name.lower():
                    continue
                competitors.append({
                    "name": name,
                    "hours": tags.get("opening_hours", ""),
                    "website": tags.get("website", ""),
                    "phone": tags.get("phone", ""),
                })
    except Exception:
        pass

    comp_text = ""
    for i, c in enumerate(competitors[:20], 1):
        comp_text += f"{i}. {c['name']}"
        if c.get("hours"):
            comp_text += f" | Hours: {c['hours']}"
        if c.get("website"):
            comp_text += f" | Web: {c['website']}"
        comp_text += "\n"
    if not comp_text:
        comp_text = "No specific competitor data found in public sources — analysis based on market knowledge."

    prompt = f"""You are a competitive intelligence analyst for small businesses. Analyze the local market.

Business: {req.business_name}
Type: {req.business_type}
Location: {req.location}
Nearby competitors ({len(competitors)} found within 3km):
{comp_text}

Return ONLY valid JSON:
{{
  "market_density": "<low|medium|high|saturated>",
  "density_note": "<1-2 sentence explanation of market crowding>",
  "top_competitors": [
    {{"name": "<competitor name>", "threat": "<high|medium|low>", "note": "<why they matter to {req.business_name}>"}}
  ],
  "gaps": ["<specific opportunity or unmet need in this local market>"],
  "positioning": "<2-3 sentences — how {req.business_name} should stand out>",
  "actions": ["<concrete action to take this month>"],
  "summary": "<3-4 sentence plain English overview of the competitive landscape and what it means for {req.business_name}>"
}}

Rules: top_competitors max 5, gaps 3-5 items, actions 3 items. Be specific to {req.location}. JSON only."""

    try:
        raw    = await call_llm(prompt, max_tokens=1200)
        result = extract_json(raw)
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

    try:
        sb.table("is_analyses").insert({
            "device_id": req.device_id,
            "type": "scout",
            "input": {"business_name": req.business_name, "business_type": req.business_type, "location": req.location},
            "result": result,
            "competitor_count": len(competitors),
        }).execute()
    except Exception:
        pass

    return {"result": result, "competitor_count": len(competitors), "location_resolved": display_name}

@app.post("/insights")
async def insights(req: InsightsRequest):
    user = get_or_create_user(req.device_id)
    if user["tier"] != "pro":
        return JSONResponse(content={"upgrade": True})

    text = req.metrics_text.strip()
    if len(text) < 30:
        return JSONResponse(status_code=400, content={"error": "Please share more detail — revenue, customers, reviews, anything that describes your business performance."})
    if len(text) > 8000:
        return JSONResponse(status_code=400, content={"error": "Too much text — trim to under ~1500 words."})

    prompt = f"""You are a business performance analyst giving a direct briefing to a small business owner.

Business: {req.business_name}

Data and metrics provided:
{text}

Return ONLY valid JSON:
{{
  "health_score": <0-100 integer>,
  "health_label": "<critical|struggling|stable|growing|thriving>",
  "trends": [
    {{"label": "<metric or area>", "direction": "<up|down|flat>", "note": "<specific observation from the data>"}}
  ],
  "anomalies": ["<anything unusual, unexpected, or worth flagging — positive or negative>"],
  "wins": ["<something going well that should be doubled down on>"],
  "actions": [
    {{"priority": "<high|medium|low>", "action": "<specific thing to do>", "why": "<brief reason>"}}
  ],
  "summary": "<3-5 sentence plain English performance digest — what is actually happening in this business, written for a busy owner>"
}}

Rules: be specific to the data provided, no generic advice. health_score honest (50=neutral, 70+=good, below 40=concerning). trends 3-5 items, anomalies 1-3, wins 1-3, actions 3. JSON only."""

    try:
        raw    = await call_llm(prompt, max_tokens=1200)
        result = extract_json(raw)
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

    try:
        sb.table("is_analyses").insert({
            "device_id": req.device_id,
            "type": "insights",
            "input": {"business_name": req.business_name, "text_length": len(text)},
            "result": result,
        }).execute()
    except Exception:
        pass

    return {"result": result}

@app.post("/checkout")
async def checkout(req: CheckoutRequest):
    try:
        session = stripe.checkout.Session.create(
            payment_method_types=["card"],
            line_items=[{"price": STRIPE_PRICE_ID, "quantity": 1}],
            mode="payment",
            success_url=f"{DOMAIN}/?activated=1",
            cancel_url=f"{DOMAIN}/",
            metadata={"device_id": req.device_id},
        )
        return {"url": session.url}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.post("/webhook/stripe")
async def stripe_webhook(request: Request):
    payload = await request.body()
    sig = request.headers.get("stripe-signature", "")
    try:
        if STRIPE_WEBHOOK:
            event = stripe.Webhook.construct_event(payload, sig, STRIPE_WEBHOOK)
        else:
            event = json.loads(payload)
    except Exception as e:
        return JSONResponse(status_code=400, content={"error": str(e)})

    etype = event.get("type", "")
    obj   = event["data"]["object"]

    if etype == "checkout.session.completed":
        device_id = obj.get("metadata", {}).get("device_id")
        customer  = obj.get("customer")
        if device_id:
            sb.table("is_users").update({"tier": "pro", "stripe_customer": customer}).eq("device_id", device_id).execute()

    elif etype == "charge.refunded":
        customer = obj.get("customer")
        if customer:
            downgrade_by_customer(customer)

    return {"ok": True}

FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend")
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="static")
