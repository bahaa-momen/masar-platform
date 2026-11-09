#!/bin/sh
# Generates the small local test files for the 1D local-file tests (AT-F*, OF-*, P-*).
# Every file carries the leak sentinel SENTINEL-1D-7f3a9c (P-3). Run from this folder.
set -e
S=SENTINEL-1D-7f3a9c
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=160x120:rate=15 -f lavfi -i sine=frequency=440 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac -metadata title="$S" -movflags +faststart clip.mp4
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=160x120:rate=15 -t 1 -c:v libx264 -pix_fmt yuv420p clip.mkv
printf 'WEBVTT\n\n00:00.000 --> 00:02.000\nSENTINEL subtitle line\n' > subs.vtt
printf '1\n00:00:00,000 --> 00:00:02,000\nline\n' > subs.srt
python3 make_images_pdfs.py "$S"
qpdf --encrypt user-pass owner-pass 256 -- doc3.pdf protected.pdf
head -c 600 doc3.pdf > broken.pdf
printf 'PK\003\004 not really a docx %s' "$S" > notes.docx
