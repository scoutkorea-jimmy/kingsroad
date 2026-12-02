// Tiptap v3 — 예전엔 index.html 인라인 모듈이 esm.sh 에서 19개 패키지를 받아 왔다(CSP script-src 에 esm.sh 전체 허용).
// 2026-12-02 보안점검 발견 5: 자체 번들(dist/editor.js, ESM)로 바꿔 script-src 를 'self' 로 좁힌다.
// 버전 3.22.5 → 3.35.1 (GHSA-j95f-988m-3j2f ReDoS, GHSA-cp6q-959q-f8rh mergeAttributes __proto__ 수정판).
// 소비처는 그대로 window.BGNJ_TIPTAP + 'wsd-tiptap-ready' 이벤트.
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Image from '@tiptap/extension-image';
import Typography from '@tiptap/extension-typography';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Color from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Youtube from '@tiptap/extension-youtube';
window.BGNJ_TIPTAP = {
  Editor, StarterKit, Placeholder, Image, Typography,
  Highlight, TextAlign, Subscript, Superscript,
  TaskList, TaskItem, Color, TextStyle,
  Table, TableRow, TableCell, TableHeader, Youtube,
};
window.dispatchEvent(new Event('wsd-tiptap-ready'));
