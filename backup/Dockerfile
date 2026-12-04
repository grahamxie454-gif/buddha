# syntax=docker/dockerfile:1
# 備份服務映像：pg_dump／pg_restore（與 db 同為 PostgreSQL 16）＋ age ＋ rclone ＋ POSIX sh 腳本。
# 建置情境是 repo 根目錄（docker-compose.yml 已設定）：docker build -f backup/Dockerfile .
# 映像內不放任何祕密：資料庫密碼、age 公鑰、rclone 設定都在執行時由 compose 注入／掛載。
FROM postgres:16-alpine

RUN apk add --no-cache age rclone tzdata

COPY scripts/lib.sh scripts/backup.sh scripts/restore.sh scripts/backup-entrypoint.sh /scripts/
# 防禦：Windows 上若檔案被轉成 CRLF，sh 會壞掉；這裡統一轉回 LF
RUN sed -i 's/\r$//' /scripts/*.sh && chmod 0755 /scripts/*.sh

# 以非 root 執行（compose 以 user: 指定 uid；任意 uid 皆可，故 HOME 與快取放 /tmp）
ENV HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    BACKUP_DIR=/backups \
    RCLONE_CONFIG=/config/rclone/rclone.conf
USER 70:70

ENTRYPOINT ["/scripts/backup-entrypoint.sh"]
CMD ["daemon"]
