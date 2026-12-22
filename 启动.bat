@echo off
chcp 65001 >nul
title 小红书原图解析工具
cd /d "%~dp0"

echo ========================================
echo   小红书笔记原图解析工具
echo ========================================
echo.

rem 检查 Node.js 是否安装
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 未检测到 Node.js，请先安装：
    echo   https://nodejs.org/
    echo.
    echo 或者直接使用免安装的 xhs-tool.exe 版本。
    pause
    exit /b 1
)

echo 正在启动服务...
echo.

rem 启动服务（后台），稍后自动打开浏览器
start /b node server.js

rem 等待服务启动
timeout /t 2 /nobreak >nul

rem 打开浏览器
start http://127.0.0.1:7777/

echo 服务已启动，浏览器已打开。
echo 访问地址：http://127.0.0.1:7777
echo 关闭本窗口或按 Ctrl+C 可停止服务。
echo.

pause
