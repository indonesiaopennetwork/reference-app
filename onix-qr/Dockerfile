# onix-qr: the ION QR service's ONIX adapter (see templates/onix-qr.yaml.tmpl).
# Same image and entrypoint as onix-bap and onix-bpp. Built from the
# reference-app root, because it bakes in the QR spec the QR service owns
# (ion-qr-code/spec/ion-qr.yaml):
#
#   docker build -f onix-qr/Dockerfile .
FROM fidedocker/onix-adapter:1.9.0

COPY onix-qr/templates/ /app/templates/
COPY ion-qr-code/spec/ion-qr.yaml /app/templates/ion-qr.yaml
COPY onix-qr/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENV ENVSUBST_VARS='${REDIS_ADDR} ${QR_SERVICE_NETWORK_URL} ${QR_ONIX_SIGNING_PRIVATE_KEY} ${QR_ONIX_SIGNING_PUBLIC_KEY} ${QR_ONIX_ENCR_PRIVATE_KEY} ${QR_ONIX_ENCR_PUBLIC_KEY}'

EXPOSE 8089

ENTRYPOINT ["/entrypoint.sh"]
CMD ["./server", "--config=/app/config/onix-qr.yaml"]
