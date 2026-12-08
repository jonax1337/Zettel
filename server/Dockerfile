# The Zettel Server as a container image, the one way it is shipped. Built from the staged Linux folder that
# server/scripts/package.mjs writes (zettel-server-<version>-linux-x86_64), whose sidecar/ folder holds the frozen
# Python sidecar that renders the PDFs and whose kosit-validator/ and jre/ folders hold the e-invoice validator and the
# Java that runs it (server.yml builds it; the compose file of the release is how it is run):
#   docker build -f server/Dockerfile <staged folder>
# The data directory is the volume /data. Behind NAT or Docker's bridge the server cannot see the
# address devices use, so pass it: … serve --data /data --public-url https://<host>:8420
# Pair from the host: docker exec <container> zettel-server pair --data /data
FROM debian:bookworm-slim

# Links the package on GHCR to the repository (visibility, and the workflow token may push to it).
LABEL org.opencontainers.image.source="https://github.com/jonax1337/Zettel" \
      org.opencontainers.image.description="Zettel Server" \
      org.opencontainers.image.licenses="MIT"

# ca-certificates for the ECB exchange rates zettel-host fetches. The rest is what the sidecar's
# WeasyPrint loads at run time (Pango, Cairo, gdk-pixbuf, HarfBuzz) and the fonts of the PDFs: the
# stylesheet asks for Helvetica or Arial, which fontconfig maps to Liberation Sans, and a slim image
# has no font at all.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates fontconfig fonts-liberation \
      libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 libcairo2 libgdk-pixbuf-2.0-0 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /data --no-create-home zettel \
 && mkdir /data \
 && chown zettel /data

# zettel-host finds the sidecar, the validator and the JRE in the folder beside it. The image has no
# Java of its own: a validation that works here ran on the bundled JRE.
COPY zettel-server zettel-host /opt/zettel/
COPY sidecar /opt/zettel/sidecar/
COPY kosit-validator /opt/zettel/kosit-validator/
COPY jre /opt/zettel/jre/
# The licence of the project and of what it ships (the EUPL text of the validator's Schematron lies in kosit-validator/).
COPY LICENSE LICENSE.node THIRD_PARTY_LICENSES.md /opt/zettel/
# The fonts of the web interface (Nunito, Nunito Sans) are under the SIL Open Font License; the texts travel with them.
COPY Nunito-OFL.txt NunitoSans-OFL.txt /opt/zettel/
ENV PATH=/opt/zettel:$PATH
# The home of the user is the data volume: fontconfig's cache for a missing system cache goes elsewhere.
ENV XDG_CACHE_HOME=/tmp/cache
USER zettel
VOLUME /data
EXPOSE 8420
ENTRYPOINT ["zettel-server"]
CMD ["serve", "--data", "/data"]
