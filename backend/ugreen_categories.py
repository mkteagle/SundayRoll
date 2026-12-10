"""Read imported UGREEN categories without running a recognition model."""

from uuid import UUID


SCENES = {
    "天空": "Sky", "婚礼": "Wedding", "山脉": "Mountains", "日出日落": "Sunrise and sunset",
    "森林": "Forest", "沙漠": "Desert", "海边": "Beach", "瀑布": "Waterfall",
    "聚会": "Party", "草原": "Grassland", "雪景": "Snow",
}

ANIMALS = {
    "狗": "Dogs", "猫": "Cats", "兔": "Rabbits", "鸟": "Birds", "龟": "Turtles",
    "刺猬": "Hedgehogs", "猪": "Pigs", "猴": "Monkeys", "虾": "Shrimp", "蛇": "Snakes",
    "蜥蜴": "Lizards", "蟹": "Crabs", "貂": "Minks", "鱼": "Fish", "鼠": "Rodents",
    "动物": "Animals", "宠物": "Pets",
}

OBJECTS = {
    **ANIMALS,
    "二维码": "QR codes", "公交车": "Buses", "出租车发票": "Taxi receipts",
    "单据": "Documents", "发票": "Invoices", "学生证": "Student IDs",
    "小轿车": "Cars", "截图": "Screenshots", "打乒乓球": "Table tennis", "打排球": "Volleyball",
    "打棒球": "Baseball", "打橄榄球": "Football", "打篮球": "Basketball", "打网球": "Tennis",
    "打羽毛球": "Badminton", "打高尔夫球": "Golf", "护照": "Passports", "摩托车": "Motorcycles",
    "支票": "Checks", "收据": "Receipts", "文本": "Text", "条形码": "Barcodes",
    "汽车票": "Bus tickets", "游泳": "Swimming", "滑雪": "Skiing", "火车": "Trains",
    "税单": "Tax forms", "美食": "Food", "自拍": "Selfies", "自行车": "Bicycles",
    "购物小票": "Shopping receipts", "踢足球": "Soccer", "银行卡": "Bank cards", "飞机": "Airplanes",
    "驾驶证": "Driver’s licenses",
}


def list_categories(query, group):
    names = {"animals": ANIMALS, "scenes": SCENES, "objects": OBJECTS}[group]
    included_labels = ANIMALS if group == "animals" else SCENES
    rows = query("""
        SELECT source_label, count(*) AS photo_count, min(photo_id::text) AS cover_photo_id
        FROM ugreen_category_photos
        WHERE (source_label = ANY(%s)) = %s
        GROUP BY source_label
        ORDER BY photo_count DESC, source_label
    """, (list(included_labels), group != "objects"))
    return [dict(row, name=names.get(row["source_label"], row["source_label"])) for row in rows]


def category_photos(query, label, cursor: UUID | None, limit):
    return matched_photo_page(query, "SELECT photo_id FROM ugreen_category_photos WHERE source_label = %s",
                              (label,), cursor, limit)


def matched_photo_page(query, membership_sql, membership_params, cursor, limit, *, include_count=False):
    cursor_sql = "WHERE photo_id > %s::uuid" if cursor else ""
    params = (*membership_params, str(cursor), limit + 1) if cursor else (*membership_params, limit + 1)
    count_sql = ", count(*) OVER () AS total_matches" if include_count else ""
    count_column = ", page.total_matches" if include_count else ""
    rows = query(f"""
        WITH page AS (
            SELECT photo_id {count_sql} FROM ({membership_sql}) matched
            {cursor_sql}
            ORDER BY photo_id LIMIT %s
        )
        SELECT page.photo_id::text,
               COALESCE(NULLIF(p.title, ''), p.original_filename, 'Untitled') AS photo_title,
               p.media_kind, p.duration_seconds,
               f.remote_url AS flickr_url {count_column}
        FROM page
        JOIN photos p ON p.id = page.photo_id
        LEFT JOIN photo_copies f ON f.photo_id = page.photo_id
            AND f.provider = 'flickr' AND f.status = 'available'
        ORDER BY page.photo_id
    """, params)
    page = {"photos": rows[:limit], "next_cursor": rows[limit - 1]["photo_id"] if len(rows) > limit else None}
    if include_count:
        page["count"] = rows[0]["total_matches"] if rows else 0
        for photo in page["photos"]:
            del photo["total_matches"]
    return page
