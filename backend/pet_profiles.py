"""Household pet names and confirmed membership of UGREEN-tagged photos."""

from contextlib import closing
from typing import Annotated
from uuid import UUID

from fastapi import HTTPException
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, Field, StringConstraints

from ugreen_categories import ANIMALS, matched_photo_page


PetName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
MAX_PHOTOS_PER_CHANGE = 250


class PetNameRequest(BaseModel):
    name: PetName


class CreatePetRequest(PetNameRequest):
    id: UUID
    photo_ids: list[UUID] = Field(min_length=1, max_length=MAX_PHOTOS_PER_CHANGE)


class ChangePetPhotosRequest(BaseModel):
    add: list[UUID] = Field(default_factory=list, max_length=MAX_PHOTOS_PER_CHANGE)
    remove: list[UUID] = Field(default_factory=list, max_length=MAX_PHOTOS_PER_CHANGE)


PROFILE_SUMMARY = """
    SELECT p.id::text AS id, p.name, count(m.photo_id) AS photo_count,
           min(m.photo_id::text) AS cover_photo_id
    FROM pet_profiles p
    LEFT JOIN pet_profile_photos m ON m.pet_id = p.id
"""


def list_profiles(query):
    return query(PROFILE_SUMMARY + "GROUP BY p.id ORDER BY lower(p.name), p.id")


def profile_photos(query, pet_id, cursor, limit):
    if not query("SELECT 1 FROM pet_profiles WHERE id = %s", (str(pet_id),)):
        raise HTTPException(404, "Pet profile not found")
    return matched_photo_page(
        query, "SELECT photo_id FROM pet_profile_photos WHERE pet_id = %s",
        (str(pet_id),), cursor, limit,
    )


def _summary(cursor, pet_id):
    cursor.execute(PROFILE_SUMMARY + "WHERE p.id = %s GROUP BY p.id", (pet_id,))
    return cursor.fetchone()


def _add_photos(cursor, pet_id, photo_ids):
    if not photo_ids:
        return
    ids = list({str(photo_id) for photo_id in photo_ids})
    cursor.execute("""
        SELECT 1
        FROM unnest(%s::uuid[]) selected(photo_id)
        WHERE NOT EXISTS (
            SELECT 1 FROM ugreen_category_photos tag
            WHERE tag.photo_id = selected.photo_id AND tag.source_label = ANY(%s)
        ) AND NOT EXISTS (
            SELECT 1 FROM pet_profile_photos member
            WHERE member.pet_id = %s AND member.photo_id = selected.photo_id
        )
        LIMIT 1
    """, (ids, list(ANIMALS), pet_id))
    if cursor.fetchone():
        raise HTTPException(422, "Choose photos from a UGREEN animal category")
    cursor.execute("""
        INSERT INTO pet_profile_photos (pet_id, photo_id)
        SELECT %s, unnest(%s::uuid[])
        ON CONFLICT DO NOTHING
    """, (pet_id, ids))


def create_profile(connect, body):
    pet_id = str(body.id)
    with closing(connect()) as connection, connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("""
            INSERT INTO pet_profiles (id, name) VALUES (%s, %s)
            ON CONFLICT (id) DO NOTHING
            RETURNING id
        """, (pet_id, body.name))
        # A retried create returns the profile without replaying membership edits.
        if cursor.fetchone():
            _add_photos(cursor, pet_id, body.photo_ids)
        return _summary(cursor, pet_id)


def rename_profile(connect, pet_id, name):
    pet_id = str(pet_id)
    with closing(connect()) as connection, connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("UPDATE pet_profiles SET name = %s WHERE id = %s RETURNING id", (name, pet_id))
        if not cursor.fetchone():
            raise HTTPException(404, "Pet profile not found")
        return _summary(cursor, pet_id)


def change_photos(connect, pet_id, body):
    pet_id = str(pet_id)
    if set(body.add) & set(body.remove):
        raise HTTPException(422, "A photo cannot be added and removed in the same change")
    with closing(connect()) as connection, connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("SELECT id FROM pet_profiles WHERE id = %s FOR NO KEY UPDATE", (pet_id,))
        if not cursor.fetchone():
            raise HTTPException(404, "Pet profile not found")
        _add_photos(cursor, pet_id, body.add)
        if body.remove:
            cursor.execute("""
                DELETE FROM pet_profile_photos WHERE pet_id = %s AND photo_id = ANY(%s::uuid[])
            """, (pet_id, [str(photo_id) for photo_id in body.remove]))
        return _summary(cursor, pet_id)
