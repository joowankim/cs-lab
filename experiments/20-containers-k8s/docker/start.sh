#!/bin/sh
# 하나 더(변형 문제): 시작 스크립트를 ENTRYPOINT exec 형식으로 띄운다
echo "starting with APP_ENV=${APP_ENV:-dev}"
python app.py
