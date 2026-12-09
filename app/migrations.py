"""Small, idempotent schema upgrades for existing databases.

Base.metadata.create_all() only creates missing tables; it never adds columns
or indexes to tables that already exist. Everything here is safe to run on
every startup.
"""
from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

NEW_COLUMNS = {
    "items": [("deleted_at", "DATETIME")],
    "documents": [("deleted_at", "DATETIME")],
}

INDEXES = [
    ("ix_items_location_id", "items", "location_id"),
    ("ix_items_category_id", "items", "category_id"),
    ("ix_items_deleted_at", "items", "deleted_at"),
    ("ix_items_name", "items", "name"),
    ("ix_item_tags_tag_id", "item_tags", "tag_id"),
    ("ix_locations_parent_id", "locations", "parent_id"),
    ("ix_custom_fields_item_id", "custom_fields", "item_id"),
    ("ix_documents_item_id", "documents", "item_id"),
    ("ix_documents_deleted_at", "documents", "deleted_at"),
]


def run_migrations(engine: Engine) -> None:
    insp = inspect(engine)
    with engine.begin() as conn:
        for table, cols in NEW_COLUMNS.items():
            existing = {c["name"] for c in insp.get_columns(table)}
            for name, ddl_type in cols:
                if name not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl_type}"))
        for name, table, col in INDEXES:
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({col})"))
