"""舊年度的 Parquet 封存（M4）：跟 csv 讀出來逐欄相同（含型別與空值）；缺檔、損壞、csv 改過都自動改讀 csv。"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from pipeline.core import archive as A
from pipeline.core import config
from pipeline.core.store import DataStore


def fill(root, years=(2024, 2025, 2026), n=20) -> DataStore:
    st = DataStore(root)
    for y in years:
        for i in range(n):
            d = date(y, 1, 1) + timedelta(days=i)
            row = {
                "date": d.isoformat(),
                "code": ["0050", "2330", "1101"],
                "name": ["元大台灣50", None, "台泥"],
                "close": [1.5, np.nan, 3.0],
            }
            st.write(
                "twse_quotes",
                d,
                pd.DataFrame({**row, "n": [1, 2, 3], "flag": [True, False, True], "empty": [None] * 3}),
            )
    st.write("fx", date(2025, 1, 1), pd.DataFrame({"date": ["2025-01-01"], "v": [30.1]}))  # 檔案太少：不封存
    return st


def archive(tmp_path, existing=frozenset()):
    return A.refresh(DataStore(tmp_path / "data"), tmp_path / "arc", set(existing))


@pytest.mark.parametrize(
    "df",
    [
        pd.DataFrame({"a": [1, 2], "b": [1.5, np.nan], "c": ["x", None], "d": [True, False]}),
        pd.DataFrame(
            {"mixed": pd.Series(["x", None, "y"], dtype=object), "nan": pd.Series(["x", np.nan, "y"], dtype=object)}
        ),
        pd.DataFrame({"allna": [np.nan, np.nan], "i": np.array([1, 2], dtype="int64")}),
        pd.DataFrame({"code": pd.Series([], dtype=str), "v": pd.Series([], dtype=float)}),
    ],
)
def test_roundtrip_keeps_types_and_missing_values(df):
    back = A.loads(A.dumps(df))
    assert A.same(back, df)
    assert list(back.columns) == list(df.columns)


def test_same_table_with_or_without_archive(tmp_path):
    want = fill(tmp_path / "data").read_range("twse_quotes")
    got = archive(tmp_path)
    assert (got["needed"], got["made"], got["failed"]) == (2, 2, [])
    st = DataStore(tmp_path / "data", archive_dir=tmp_path / "arc")
    df = st.read_range("twse_quotes")
    assert st.cache is not None and st.cache.arch is not None and st.cache.arch.hits == 2
    assert A.same(df, want)
    # 同時有快取：先用封存建快取，下次直接用快取
    for arch_hits, cache_hits in ((2, 0), (0, 2)):
        both = DataStore(tmp_path / "data", tmp_path / "cache", tmp_path / "arc")
        assert A.same(both.read_range("twse_quotes"), want)
        assert (both.cache.arch.hits, both.cache.hits) == (arch_hits, cache_hits)


def test_broken_missing_or_outdated_archive_falls_back_to_csv(tmp_path, caplog):
    st = fill(tmp_path / "data")
    archive(tmp_path)
    files = sorted((tmp_path / "arc").glob("*.parquet"))
    files[0].write_bytes(b"broken")
    files[1].unlink()
    want = st.read_range("twse_quotes")
    a = DataStore(tmp_path / "data", archive_dir=tmp_path / "arc")
    assert A.same(a.read_range("twse_quotes"), want)
    assert a.cache.arch.hits == 0 and a.cache.arch.failed == [files[0].name]
    assert "改讀 csv" in caplog.text
    # csv 回補過：雜湊對不上，讀到的是新的內容；重做時舊檔列為過期
    archive(tmp_path)
    names = {p.name for p in (tmp_path / "arc").glob("*.parquet")}
    st.write("twse_quotes", date(2024, 1, 3), pd.DataFrame({"date": ["2024-01-03"], "code": ["9999"], "close": [7.0]}))
    b = DataStore(tmp_path / "data", archive_dir=tmp_path / "arc")
    assert "9999" in set(b.read_range("twse_quotes")["code"])
    got = archive(tmp_path, names)
    assert got["made"] == 1 and len(got["obsolete"]) == 1 and got["obsolete"][0].startswith("twse_quotes-2024-")


def test_existing_files_are_not_made_again(tmp_path):
    fill(tmp_path / "data")
    archive(tmp_path)
    names = {p.name for p in (tmp_path / "arc").glob("*.parquet")}
    for p in (tmp_path / "arc").glob("*.parquet"):
        p.unlink()
    assert archive(tmp_path, names)["made"] == 0


def test_table_that_does_not_survive_is_not_archived(tmp_path, monkeypatch):
    fill(tmp_path / "data")
    monkeypatch.setattr(A, "same", lambda a, b: False)
    got = archive(tmp_path)
    assert got["made"] == 0 and len(got["failed"]) == 2 and not list((tmp_path / "arc").glob("*.parquet"))


def test_setting_can_switch_back_to_csv(tmp_path, monkeypatch):
    from pipeline.derive import export

    seen = []

    class Stop(Exception):
        pass

    def store(*args):
        seen.append(args)
        raise Stop

    monkeypatch.setattr(export, "DataStore", store)
    for mode in ("parquet", "csv"):
        monkeypatch.setitem(config.load("storage"), "history", mode)
        with pytest.raises(Stop):
            export.build_web(tmp_path, tmp_path / "out", archive_dir=tmp_path / "arc")
    assert [a[2] for a in seen] == [tmp_path / "arc", None]
