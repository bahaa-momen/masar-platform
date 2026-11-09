# الملفات المضافة والمعدّلة في 1D

مقابل النسخة الاحتياطية `phase1-pre-1D-20261107-1601.tar.gz`. الـ Diff الكامل: `docs/diff-1D.patch`.

## الملفات المعدّلة (10)

| الملف | الفحص |
|---|---|
| `CHANGELOG.md` | insert-only doc: all original lines kept in order |
| `README.md` | insert-only doc: all original lines kept in order |
| `package.json` | only approved positions changed |
| `scripts/build.mjs` | only approved positions changed |
| `scripts/static-checks.mjs` | only approved positions changed |
| `src/config/routes.ts` | only approved positions changed |
| `src/i18n/ar.json` | only approved positions changed |
| `src/i18n/en.json` | only approved positions changed |
| `src/preview/PreviewApp.tsx` | only approved positions changed |
| `src/preview/router.ts` | only approved positions changed |

## الملفات الجديدة (72)

| الملف | البايت | SHA-256 (أول 16) |
|---|---|---|
| `docs/decision-update-2026-11-07-1D-delivery.md` | 4373 | `5f12e59421456ffb` |
| `docs/decision-update-2026-11-07-1D-previews.md` | 1887 | `716d1f83fc77226e` |
| `docs/diff-1D.patch` | 533313 | `3ece89fb930f05e8` |
| `docs/manual-checklist-1D.md` | 4207 | `77f2b077c4bdbe42` |
| `docs/test-report-1D.md` | 27742 | `383e3181b5bb248e` |
| `src/features/app/AppGallery.tsx` | 3585 | `c9c5c615620cb785` |
| `src/features/app/Gate.tsx` | 3481 | `bcb33a2f18ea00cd` |
| `src/features/app/RoutedTabs.tsx` | 2715 | `f55aa36bee614f1d` |
| `src/features/app/StudentApp.tsx` | 3960 | `66ef16adbc31867a` |
| `src/features/app/app.css` | 31123 | `a3d5fdbc935fd2d2` |
| `src/features/app/common.tsx` | 3769 | `b3c7390d058ad888` |
| `src/features/app/files/LocalFileOpener.tsx` | 4443 | `f6994e44a80153bb` |
| `src/features/app/files/LocalViewer.tsx` | 18961 | `5f1a4b6b91e9ebf0` |
| `src/features/app/files/pdf.ts` | 2990 | `8de513c31635216b` |
| `src/features/app/files/session.ts` | 5150 | `86de5f74cd326024` |
| `src/features/app/nav.ts` | 3201 | `5545e5c1603d91e1` |
| `src/features/app/pages/Calendar.tsx` | 9474 | `294f66acc0d83461` |
| `src/features/app/pages/Courses.tsx` | 12127 | `67d71e419ce36459` |
| `src/features/app/pages/Exams.tsx` | 1630 | `ff5a3ff1f9add59e` |
| `src/features/app/pages/Home.tsx` | 17359 | `6b051345a4af146f` |
| `src/features/app/pages/Lectures.tsx` | 2587 | `ffae3e31630cc91d` |
| `src/features/app/pages/Library.tsx` | 16457 | `cabd7d81da50b206` |
| `src/features/app/pages/Mine.tsx` | 7822 | `8db47db1171d9277` |
| `src/features/app/pages/Performance.tsx` | 8012 | `d86a29498a363c33` |
| `src/features/app/pages/Placeholders.tsx` | 2050 | `d1eb53a8d3ba45fc` |
| `src/features/app/pages/Tasks.tsx` | 3712 | `36603baa7a1437e0` |
| `src/features/app/pages/Timetable.tsx` | 10528 | `b0f0adae4a8007e2` |
| `src/features/app/pages/index.tsx` | 1224 | `44a177b0092b5f44` |
| `src/features/app/pages/items.tsx` | 6218 | `dca78d48650705e7` |
| `src/features/app/shell/AppShell.tsx` | 10664 | `47352ead6ce84d4e` |
| `src/features/app/shell/NotificationsPopover.tsx` | 3216 | `f144355e96aa2db4` |
| `src/features/app/shell/QuickAdd.tsx` | 5231 | `ca01d653ddcd06c4` |
| `src/features/app/shell/SearchDialog.tsx` | 3774 | `7dc32cba846c1e8f` |
| `src/features/app/shell/StudentSimPanel.tsx` | 6029 | `8cd2e1753c17eeb3` |
| `src/features/app/state.tsx` | 2106 | `e032bf8ce42208a8` |
| `src/features/app/useStudy.ts` | 964 | `cf67df12c52a7b83` |
| `src/features/app/when.ts` | 2790 | `34e9b8f48e5ecfed` |
| `src/lib/clock.tsx` | 1781 | `6ffc2c041b25c7b2` |
| `src/lib/conflicts.ts` | 1851 | `55d49469fa4b6523` |
| `src/lib/tz.ts` | 4082 | `bc3a191e933a91f5` |
| `src/services/data/DataGate.tsx` | 3712 | `1ce8f0084c634b63` |
| `src/services/data/mock/buildMockData.ts` | 8693 | `457aeb92fec3c808` |
| `src/services/data/mock/content.json` | 17439 | `8bed927f449e3a51` |
| `src/services/data/mock/mockRepositories.ts` | 2048 | `dd55e197d13ac628` |
| `src/services/data/repositories.ts` | 1574 | `33a3d3be2af4849c` |
| `src/services/data/types.ts` | 4066 | `c2d9428290213d64` |
| `tests/diff-allowlist.mjs` | 5479 | `0b44174c08697fb8` |
| `tests/e2e-student-files.mjs` | 28167 | `a9ae082f2bd86964` |
| `tests/e2e-student.mjs` | 38037 | `347cd3cd39628115` |
| `tests/fixtures/1d/broken.pdf` | 600 | `6148c8be4e87afc8` |
| `tests/fixtures/1d/cjk.pdf` | 24261 | `87dd56751a3c9fbb` |
| `tests/fixtures/1d/clip.mkv` | 5661 | `8ab487e34d2ddb9e` |
| `tests/fixtures/1d/clip.mp4` | 27647 | `55148ce583810b0b` |
| `tests/fixtures/1d/doc3.pdf` | 25430 | `fe90a1735d445a76` |
| `tests/fixtures/1d/evil.svg` | 244 | `a64597e92e31f2ff` |
| `tests/fixtures/1d/make-fixtures.sh` | 849 | `3d9a8e121239daa5` |
| `tests/fixtures/1d/make_images_pdfs.py` | 1675 | `8b68aeaa5d66c34c` |
| `tests/fixtures/1d/notes.docx` | 41 | `9e9dc3e8a16fffec` |
| `tests/fixtures/1d/pic.jpg` | 11182 | `e48d861774f62935` |
| `tests/fixtures/1d/pic.png` | 3005 | `b850bd8089b26089` |
| `tests/fixtures/1d/protected.pdf` | 26485 | `c2a20297bb9bdf7c` |
| `tests/fixtures/1d/subs.srt` | 37 | `65f59e9161f64995` |
| `tests/fixtures/1d/subs.vtt` | 55 | `d0b19375e2abf9fb` |
| `tests/fixtures/1d/صورة-تجريبية.png` | 3005 | `b850bd8089b26089` |
| `tests/g1-paired.sh` | 598 | `abafc45d7b005f53` |
| `tests/g1-snapshots.mjs` | 3589 | `e512cf9d7b21c3e2` |
| `tests/measure-charset.mjs` | 1237 | `ba86382c48cd9c5f` |
| `tests/measure-d27.mjs` | 2125 | `1b7c753db27a2d6e` |
| `tests/measure-local-files.mjs` | 4407 | `d8f890cf8a45db67` |
| `tests/screenshots-1d.mjs` | 2076 | `f8cdbe6c90f78bf0` |
| `tests/student-harness.mjs` | 5324 | `982b0aa312bb78d1` |
| `tests/unit-student.mjs` | 10901 | `13cb1e3a562f080f` |

`dist/` و`reports/` ناتجان عن البناء والاختبارات وليسا ضمن القائمة.
