"""Create the atlas database next to the dev one, unless it is there already."""

import asyncio
import os

import asyncpg
from app.core.config import settings


async def main() -> None:
    connection = await asyncpg.connect(
        host=settings.POSTGRES_SERVER,
        port=settings.POSTGRES_PORT,
        user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD,
        database="postgres",
    )
    name = os.environ["POSTGRES_DB"]
    try:
        exists = await connection.fetchval(
            "select 1 from pg_database where datname = $1", name
        )
        if not exists:
            await connection.execute(f'create database "{name}"')
            print(f"Created database {name}")
    finally:
        await connection.close()


asyncio.run(main())
