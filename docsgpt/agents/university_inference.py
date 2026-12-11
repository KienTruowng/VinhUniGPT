"""Bound admission to the single campus Qwen runner across Web API processes."""

from collections.abc import Iterator
from contextlib import contextmanager
from time import monotonic, sleep
from uuid import uuid4

from redis.exceptions import RedisError

from docsgpt.activity.flags import check_stream
from docsgpt.cache import LOCK_RELEASE_LUA, get_redis_instance

_ACTIVE = 'vinhgpt:qwen:active'
_WAITING = 'vinhgpt:qwen:waiting'
_WAIT_SECONDS = 16
_ACTIVE_SECONDS = 180
_WAITING_LIMIT = 4
_ADMIT = """
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local rank = redis.call('ZRANK', KEYS[1], ARGV[1])
if (rank == false or rank == 0) and (rank == 0 or redis.call('ZCARD', KEYS[1]) == 0) then
    if redis.call('SET', KEYS[2], ARGV[1], 'NX', 'EX', ARGV[4]) then
        redis.call('ZREM', KEYS[1], ARGV[1])
        return 1
    end
end
if rank == false then
    if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
        return 0
    end
    redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
    redis.call('PEXPIRE', KEYS[1], ARGV[3])
end
return 2
"""


class LocalInferenceBusy(Exception):
    """The caller was not admitted to the local model runner."""


@contextmanager
def local_inference_slot(message_id: str | None) -> Iterator[None]:
    """Wait in a bounded FIFO, remove cancelled turns and release only our own lease."""
    client = get_redis_instance()
    if client is None:
        raise LocalInferenceBusy()
    ticket = uuid4().hex
    deadline = monotonic() + _WAIT_SECONDS
    admitted = False
    try:
        while monotonic() < deadline:
            check_stream(message_id)
            try:
                decision = client.eval(
                    _ADMIT, 2, _WAITING, _ACTIVE, ticket, _WAITING_LIMIT, 1000 * _WAIT_SECONDS, _ACTIVE_SECONDS,
                )
            except RedisError as error:
                raise LocalInferenceBusy() from error
            if decision == 1:
                admitted = True
                break
            if decision == 0:
                break
            sleep(0.2)
        if not admitted:
            raise LocalInferenceBusy()
        yield
    finally:
        try:
            if admitted:
                client.eval(LOCK_RELEASE_LUA, 1, _ACTIVE, ticket)
            else:
                client.zrem(_WAITING, ticket)
        except RedisError:
            # Both keys have expiries, including when this process disappears.
            pass
