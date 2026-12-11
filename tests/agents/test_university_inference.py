from unittest.mock import Mock

import pytest
from redis.exceptions import ConnectionError

from docsgpt.agents import university_inference as gate
from docsgpt.core.run_budget import StreamCancelled


def test_releases_an_admitted_ticket(monkeypatch):
    redis = Mock()
    redis.eval.side_effect = [2, 1, 1]
    monkeypatch.setattr(gate, 'get_redis_instance', lambda: redis)
    monkeypatch.setattr(gate, 'sleep', lambda seconds: None)
    monkeypatch.setattr(gate, 'check_stream', Mock())

    with gate.local_inference_slot('turn'):
        assert redis.eval.call_count == 2
    ticket = redis.eval.call_args_list[0].args[4]
    redis.eval.assert_called_with(gate.LOCK_RELEASE_LUA, 1, gate._ACTIVE, ticket)


@pytest.mark.parametrize('decision', [0, ConnectionError('offline')])
def test_rejects_full_or_unavailable_admission(monkeypatch, decision):
    redis = Mock()
    redis.eval.side_effect = [decision]
    monkeypatch.setattr(gate, 'get_redis_instance', lambda: redis)
    monkeypatch.setattr(gate, 'check_stream', Mock())

    with pytest.raises(gate.LocalInferenceBusy), gate.local_inference_slot(None):
        pytest.fail('Overloaded request should not run')
    redis.zrem.assert_called_once_with(gate._WAITING, redis.eval.call_args.args[4])


def test_cancelling_a_waiter_removes_only_its_ticket(monkeypatch):
    redis = Mock()
    redis.eval.return_value = 2
    monkeypatch.setattr(gate, 'get_redis_instance', lambda: redis)
    monkeypatch.setattr(gate, 'check_stream', Mock(side_effect=[None, StreamCancelled()]))
    monkeypatch.setattr(gate, 'sleep', lambda seconds: None)

    with pytest.raises(StreamCancelled), gate.local_inference_slot('turn'):
        pytest.fail('Cancelled request should not run')
    assert redis.eval.call_count == 1
    redis.zrem.assert_called_once_with(gate._WAITING, redis.eval.call_args.args[4])
