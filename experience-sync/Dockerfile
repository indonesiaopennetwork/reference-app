# ION Experience sync server: Python standard library only, nothing to install.
# Keeps its state in memory, so it must run as exactly one instance.
FROM python:3.12-alpine

WORKDIR /app
COPY server.py /app/server.py

ENV PORT=8080
EXPOSE 8080
USER nobody
CMD ["python", "-u", "/app/server.py"]
