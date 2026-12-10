ALTER TABLE ugreen_people_albums
    ADD COLUMN birthday_year smallint,
    ADD CONSTRAINT ugreen_people_valid_birth_year CHECK (
        birthday_year IS NULL OR (
            birthday_year BETWEEN 1 AND 9999
            AND birthday_month IS NOT NULL AND birthday_day IS NOT NULL
            AND (
                birthday_month <> 2 OR birthday_day <> 29
                OR (birthday_year % 4 = 0 AND (birthday_year % 100 <> 0 OR birthday_year % 400 = 0))
            )
        )
    );
