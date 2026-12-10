#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
cc -std=c11 -Ifirmware/components/pt_protocol/include -c firmware/components/pt_protocol/src/pt_protocol.c -o "$build_dir/protocol.o"
c++ -std=c++17 -Wall -Wextra -Ifirmware/main -Ifirmware/components/pt_protocol/include tests/native.cpp firmware/main/core.cpp firmware/main/jobs.cpp "$build_dir/protocol.o" -o "$build_dir/test"
"$build_dir/test"
c++ -std=c++17 -Wall -Wextra -Ifirmware/main tests/boot-button.cpp -o "$build_dir/boot-button-test"
"$build_dir/boot-button-test"
cc -std=c11 -Ifirmware/components/pt_protocol/include -Ifirmware/components/pt_session/include -Ifirmware/components/pt_transport/include -c firmware/components/pt_session/src/pt_session.c -o "$build_dir/session.o"
c++ -std=c++17 -Wall -Wextra -Ifirmware/components/pt_protocol/include -Ifirmware/components/pt_session/include -Ifirmware/components/pt_transport/include tests/session.cpp "$build_dir/session.o" "$build_dir/protocol.o" -o "$build_dir/session-test"
"$build_dir/session-test"
c++ -std=c++17 -Wall -Wextra -Ifirmware/main tests/password.cpp -lcrypto -o "$build_dir/password-test"
"$build_dir/password-test"
