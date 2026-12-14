import os


def env_str(key: str, default: str) -> str:
    value = os.environ.get(key)
    return value if value else default


def env_int(key: str, default: int) -> int:
    try:
        return int(os.environ[key])
    except (KeyError, ValueError):
        return default
