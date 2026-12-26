"""每日檔讀取的快取（M5）：有沒有快取結果都一樣；內容變了、快取壞了就重讀。"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

from pipeline.core import framecache
from pipeline.core.store import DataStore, share_strings


def fill(root, years=(2024, 2025, 2026), n=25) -> DataStore:
    st = DataStore(root)
    for y in years:
        for i in range(n):
            d = date(y, 1, 1) + timedelta(days=i)
            st.write(
                "twse_quotes",
                d,
                pd.DataFrame(
                    {
                        "date": d.isoformat(),
                        "code": ["0050", "2330"],
                        "name": ["元大台灣50", None],
                        "close": [1.5, np.nan],
                    }
                ),
            )
    return st


def test_cached_read_is_identical(tmp_path):
    plain = fill(tmp_path / "data")
    want = plain.read_range("twse_quotes")
    for hits, misses in ((0, 2), (2, 0)):  # 第一次建快取、第二次用快取；今年的檔案每次都直接讀
        st = DataStore(tmp_path / "data", tmp_path / "cache")
        pd.testing.assert_frame_equal(st.read_range("twse_quotes"), want)
        assert st.cache is not None and (st.cache.hits, st.cache.misses) == (hits, misses)


def test_this_year_is_cached_by_month(tmp_path):
    st = fill(tmp_path / "data", years=(2025,), n=20)
    for i in range(20):
        d = date(2025, 2, 1) + timedelta(days=i)
        st.write("twse_quotes", d, pd.DataFrame({"date": [d.isoformat()], "code": ["2330"], "close": [1.0]}))
    want = st.read_range("twse_quotes")
    for hits, misses in ((0, 1), (1, 0)):  # 1 月過完了；2 月是最後一個月，每次都直接讀
        c = DataStore(tmp_path / "data", tmp_path / "cache")
        pd.testing.assert_frame_equal(c.read_range("twse_quotes"), want)
        assert c.cache is not None and (c.cache.hits, c.cache.misses) == (hits, misses)
    assert [p.name[:6] for p in (tmp_path / "cache" / "twse_quotes").iterdir()] == ["202501"]


def test_changed_file_is_read_again(tmp_path):
    st = fill(tmp_path / "data")
    DataStore(tmp_path / "data", tmp_path / "cache").read_range("twse_quotes")
    fix = pd.DataFrame({"date": ["2024-01-03"], "code": ["2330"], "name": ["台積電"], "close": [600.0]})
    st.write("twse_quotes", date(2024, 1, 3), fix)  # 回補改寫了一天
    again = DataStore(tmp_path / "data", tmp_path / "cache")
    pd.testing.assert_frame_equal(again.read_range("twse_quotes"), st.read_range("twse_quotes"))
    assert again.cache is not None and (again.cache.hits, again.cache.misses) == (1, 1)
    assert len(list((tmp_path / "cache" / "twse_quotes").glob("2024-*.pkl"))) == 1  # 舊的清掉


def test_broken_cache_and_new_rules_fall_back_to_csv(tmp_path, monkeypatch):
    st = fill(tmp_path / "data")
    want = st.read_range("twse_quotes")
    DataStore(tmp_path / "data", tmp_path / "cache").read_range("twse_quotes")
    for p in (tmp_path / "cache" / "twse_quotes").glob("*.pkl"):
        p.write_bytes(b"broken")
    pd.testing.assert_frame_equal(DataStore(tmp_path / "data", tmp_path / "cache").read_range("twse_quotes"), want)
    monkeypatch.setattr(framecache, "VERSION", 99)
    again = DataStore(tmp_path / "data", tmp_path / "cache")
    again.read_range("twse_quotes")
    assert again.cache is not None and again.cache.misses == 2


def test_share_strings_keeps_values():
    df = pd.DataFrame({"code": ["2330", None, "2330", "0050"], "v": [1.0, 2.0, np.nan, 4.0]})
    got = share_strings(df.copy())
    pd.testing.assert_frame_equal(got, df)
    ids = [id(x) for x in got["code"].array._ndarray]  # type: ignore[attr-defined]
    assert ids[0] == ids[2]
