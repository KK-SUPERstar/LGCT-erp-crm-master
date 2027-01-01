"""让 tests/architecture_invariants 下的用例能 `import _invariants`。

pytest 默认只把测试文件所在目录加进 sys.path，本包按目录分层（tenant_isolation/ 等），
因此在这里显式把本目录加入 import 路径，避免依赖调用方的 PYTHONPATH 设置。
"""
from __future__ import annotations

import sys
from pathlib import Path

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
