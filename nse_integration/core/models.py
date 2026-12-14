from pydantic import BaseModel, Field
from typing import Literal, Optional

class TenantCredentials(BaseModel):
    tenant_id: str = Field(..., description="Unique SaaS Partner ID (e.g., HOUSE, MFD_001, RIA_002)")
    role: Literal["MFD", "RIA"] = Field(..., description="SEBI License Category: MFD (Regular) or RIA (Direct)")
    environment: Literal["UAT", "PROD"] = Field(default="UAT")
    member_id: str
    user_id: str
    api_key: str
    api_secret: str
    arn_ria_code: Optional[str] = None
    euin: Optional[str] = None
