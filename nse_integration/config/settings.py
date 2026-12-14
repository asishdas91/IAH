import os
from dotenv import load_dotenv
from core.models import TenantCredentials

load_dotenv()

DEFAULT_ENV = os.getenv("ENVIRONMENT", "UAT").upper()
INTERNAL_API_SECRET = os.getenv("INTERNAL_API_SECRET", "change_this_internal_gateway_secret")

if INTERNAL_API_SECRET == "change_this_internal_gateway_secret":
    # Not fatal, so a deploy cannot take the gateway down, but it must be fixed.
    import logging
    logging.getLogger("uvicorn.error").warning(
        "INTERNAL_API_SECRET is still the shipped default. Set a long random value in .env "
        "(and the same value as NSE_GATEWAY_SECRET in the backend .env)."
    )

NSE_BASE_URLS = {
    "UAT": os.getenv("UAT_BASE_URL", "https://nseindia.com").rstrip("/"),
    "PROD": os.getenv("PROD_BASE_URL", "https://www.nseinvest.com").rstrip("/")
}

def get_house_credentials(env: str = None) -> TenantCredentials:
    target_env = (env or DEFAULT_ENV).upper()
    if target_env == "PROD":
        return TenantCredentials(
            tenant_id="HOUSE_PROD",
            role=os.getenv("HOUSE_ROLE", "MFD"),
            environment="PROD",
            member_id=os.getenv("PROD_MEMBER_ID", ""),
            user_id=os.getenv("PROD_USER_ID", ""),
            api_key=os.getenv("PROD_API_KEY", ""),
            api_secret=os.getenv("PROD_API_SECRET", ""),
            arn_ria_code=os.getenv("PROD_ARN_RIA_CODE", ""),
            euin=os.getenv("PROD_EUIN", "")
        )
    return TenantCredentials(
        tenant_id="HOUSE_UAT",
        role=os.getenv("HOUSE_ROLE", "MFD"),
        environment="UAT",
        member_id=os.getenv("UAT_MEMBER_ID", ""),
        user_id=os.getenv("UAT_USER_ID", ""),
        api_key=os.getenv("UAT_API_KEY", ""),
        api_secret=os.getenv("UAT_API_SECRET", ""),
        arn_ria_code=os.getenv("UAT_ARN_RIA_CODE", ""),
        euin=os.getenv("UAT_EUIN", "")
    )
