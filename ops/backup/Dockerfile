# Nightly pg_dump to S3-compatible storage. Build context: ops/backup. Run it as a Railway cron service.
# The client major version must be at least the server's (Postgres 18).
FROM alpine:3.23
RUN apk add --no-cache postgresql18-client aws-cli curl
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh
USER nobody
ENTRYPOINT ["/usr/local/bin/backup.sh"]
