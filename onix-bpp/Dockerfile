FROM fidedocker/onix-adapter:1.9.0

COPY templates/ /app/templates/
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENV ENVSUBST_VARS='${REDIS_ADDR} ${NETWORK_PARTICIPANT} ${BPP_ONIX_KEY_ID} ${BPP_ONIX_SIGNING_PRIVATE_KEY} ${BPP_ONIX_SIGNING_PUBLIC_KEY} ${BPP_ONIX_ENCR_PRIVATE_KEY} ${BPP_ONIX_ENCR_PUBLIC_KEY} ${BPP_URL} ${QR_SERVICE_URL}'

# The QR service (qr-service) for the qr/* route and its spec; terraform
# sets the real one. The default is a valid but unreachable URL, so an
# image rolled out before terraform sets it still starts: qr/* calls fail
# and the QR spec is skipped, nothing else changes.
ENV QR_SERVICE_URL=https://qr-service.invalid

ENTRYPOINT ["/entrypoint.sh"]
CMD ["sh", "-c", "./server --config=/app/config/local-simple-bpp.yaml"]
