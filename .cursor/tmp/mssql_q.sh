#!/usr/bin/env bash
# Helper: chạy SQL vào container MSSQL, đọc SQL từ stdin.
DIR="$(cd "$(dirname "$0")" && pwd)"
PW="$(docker inspect cbt-mssql --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^MSSQL_SA_PASSWORD=' | cut -d= -f2-)"
docker exec -i cbt-mssql /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$PW" -d cbt_portal -h -1 -W -i /dev/stdin
