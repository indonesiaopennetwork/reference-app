# Load .env if it exists — makes DB_* vars available to the server.
ifneq (,$(wildcard cmd/server/.env))
  include cmd/server/.env
  export
endif

.PHONY: run build test tidy migrate-up migrate-down migrate-status sqlc

## run: start qr-service (loads .env automatically)
run:
	go run ./cmd/server/...

## build: compile the server binary to ./bin/qr-service
build:
	go build -o bin/qr-service ./cmd/server/...

## test: run unit tests
test:
	go test ./...

## tidy: sync go.mod / go.sum
tidy:
	go mod tidy

## migrate-up: apply all pending Tern migrations
migrate-up:
	cd db/migrations && tern migrate --config tern.conf

## migrate-down: roll back the last migration
migrate-down:
	cd db/migrations && tern migrate --destination -1 --config tern.conf

## migrate-status: show current migration version
migrate-status:
	cd db/migrations && tern status --config tern.conf

## sqlc: regenerate type-safe Go code from SQL queries (sqlc in Docker)
sqlc:
	docker run --rm -v "$(CURDIR)/db:/src" -w /src sqlc/sqlc:1.29.0 generate
