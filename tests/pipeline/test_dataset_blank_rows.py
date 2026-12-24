import pandas as pd

from pipeline.derive.dataset import with_code


def test_blank_placeholder_rows_are_dropped() -> None:
    df = pd.DataFrame({"code": [float("nan"), "", "063469"], "situation": [None, "", "連續二次"]})
    assert with_code(df)["code"].tolist() == ["063469"]
    assert with_code(pd.DataFrame()).empty
