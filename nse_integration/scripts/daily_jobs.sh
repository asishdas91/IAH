#!/bin/bash
set -e
cd /root/nse_integration
source .env

JOB_TYPE=$1
SECRET=${INTERNAL_API_SECRET:-change_this_internal_gateway_secret}

if [ "$JOB_TYPE" == "SCH" ]; then
  curl -s -X POST http://localhost:8001/v1/schemes/sync \
    -H "Content-Type: application/json" \
    -H "x-gateway-secret: $SECRET" \
    -d '{"environment":"PROD","file_type":"SCH"}' >> logs/cron_sync.log 2>&1
  echo "" >> logs/cron_sync.log
elif [ "$JOB_TYPE" == "NAV" ]; then
  curl -s -X POST http://localhost:8001/v1/schemes/sync \
    -H "Content-Type: application/json" \
    -H "x-gateway-secret: $SECRET" \
    -d '{"environment":"PROD","file_type":"NAV"}' >> logs/cron_sync.log 2>&1
  echo "" >> logs/cron_sync.log
elif [ "$JOB_TYPE" == "BACKUP" ]; then
  STAMP=$(date +%Y%m%d_%H%M%S)
  tar -czf backups/nse_data_backup_${STAMP}.tar.gz data/ logs/nse_audit.jsonl
  find backups/ -name "nse_data_backup_*.tar.gz" -mtime +14 -delete
fi
