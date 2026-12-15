import os
import uvicorn
from dotenv import load_dotenv

load_dotenv()

if __name__ == "__main__":
    # GATEWAY_PORT lets a second (UAT) gateway run beside production; default stays 8001.
    uvicorn.run("api.server:app", host="127.0.0.1", port=int(os.getenv("GATEWAY_PORT", "8001")), reload=False)
