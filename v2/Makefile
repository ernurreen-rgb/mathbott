.PHONY: dev-infra dev-down migrate lint-backend test-math test-backend test-etl export-openapi

dev-infra:
	docker compose -f docker-compose.dev.yml up -d

dev-down:
	docker compose -f docker-compose.dev.yml down

migrate:
	cd backend && alembic upgrade head

lint-backend:
	cd backend && ruff check src tests && ruff format --check src tests && mypy --strict src

test-math:
	cd backend && pytest tests/math_engine -v

test-backend:
	cd backend && pytest tests -v

test-etl:
	cd etl && pytest tests -v

export-openapi:
	cd backend && python -m qazmath.scripts.export_openapi --output ../openapi.json
