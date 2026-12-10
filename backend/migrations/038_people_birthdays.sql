ALTER TABLE ugreen_people_albums
    ADD COLUMN birthday_month smallint,
    ADD COLUMN birthday_day smallint,
    ADD CONSTRAINT ugreen_people_valid_birthday CHECK (
        (birthday_month IS NULL AND birthday_day IS NULL)
        OR (
            birthday_month IS NOT NULL AND birthday_day IS NOT NULL
            AND birthday_month BETWEEN 1 AND 12
            AND birthday_day BETWEEN 1 AND CASE
                WHEN birthday_month = 2 THEN 29
                WHEN birthday_month IN (4, 6, 9, 11) THEN 30
                ELSE 31
            END
        )
    );
