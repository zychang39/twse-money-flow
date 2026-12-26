"""twse-money-flow 資料 pipeline。"""

# 部署流程的幾個小步驟（pipeline.deploy plan／resolve／record／mark）刻意不裝套件就執行，所以沒有 pandas 時不能失敗
try:
    import pandas as pd
except ModuleNotFoundError:
    pass
else:
    # 裝了 pyarrow（只給舊年度封存用；core/archive.py）之後，pandas 預設會把所有文字欄位改用 pyarrow 存。
    # 固定用原本的方式：計算結果、記憶體用法（store.share_strings）都跟沒裝時一樣。
    pd.set_option("mode.string_storage", "python")
