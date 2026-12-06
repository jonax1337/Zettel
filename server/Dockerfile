# The Zettel Server as a container image, built from the Linux release archive (server/scripts/package.mjs):
#   docker build -f server/Dockerfile <unpacked zettel-server-<version>-linux-x86_64>
# The data directory is the volume /data. Behind NAT or Docker's bridge the server cannot see the
# address devices use, so pass it: … serve --data /data --public-url https://<host>:8420
# Pair from the host: docker exec <container> zettel-server pair --data /data
FROM debian:bookworm-slim

# Links the package on GHCR to the repository (visibility, and the workflow token may push to it).
LABEL org.opencontainers.image.source="https://github.com/jonax1337/Zettel" \
      org.opencontainers.image.description="Zettel Server" \
      org.opencontainers.image.licenses="MIT"

# ca-certificates for the ECB exchange rates zettel-host fetches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /data --no-create-home zettel \
 && mkdir /data \
 && chown zettel /data

COPY zettel-server zettel-host /opt/zettel/
ENV PATH=/opt/zettel:$PATH
USER zettel
VOLUME /data
EXPOSE 8420
ENTRYPOINT ["zettel-server"]
CMD ["serve", "--data", "/data"]
