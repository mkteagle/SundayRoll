"""Direct Flickr backup's file type and size rules, shared with coverage reporting."""

IMAGE_FORMATS = frozenset({".jpg", ".jpeg", ".png", ".gif", ".heic", ".heif", ".tiff", ".tif", ".bmp"})
VIDEO_FORMATS = frozenset({".mp4", ".mov", ".avi", ".wmv", ".mpeg", ".mpg", ".3gp", ".m2ts", ".ogg", ".ogv"})
IMAGE_MAX_BYTES = 200_000_000
VIDEO_MAX_BYTES = 1_000_000_000
