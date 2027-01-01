# Copyright 2026 BeingQ-space
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.


"""
DocuRAG: private, cited answers from your own documents.

Importing the package first turns off the usage telemetry that some libraries
send by default (Chroma, Hugging Face, Gradio), before any of them is loaded
(a value you set yourself in the environment is kept), then puts the network
guard in place, which refuses outside connections when internet access is off.
"""


import os

for _name, _value in (
    ("ANONYMIZED_TELEMETRY", "False"),      # Chroma
    ("HF_HUB_DISABLE_TELEMETRY", "1"),      # Hugging Face downloads
    ("GRADIO_ANALYTICS_ENABLED", "False"),  # Gradio
    ("DO_NOT_TRACK", "1"),                  # libraries that follow the common opt-out
):
    os.environ.setdefault(_name, _value)

from .core import network as _network  # noqa: E402  (after the switches above)

_network.install()                     # Internet access switch: refuses outside connections when off

from .core import keys as _keys  # noqa: E402

_keys.load_into_environment()          # API keys saved in the macOS Keychain (Settings > Models & keys)
