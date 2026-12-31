import type { Collection, KnowledgeDocument, Member, SearchHit } from '../src/api/types'

export const seedDocuments: KnowledgeDocument[] = [
  { id: 'doc-1', name: 'סקירת ארכיטקטורה.pptx', type: 'pptx', sizeBytes: 4_404_019, status: 'ready', error: null, uploadedAt: '2026-12-20T09:12:00Z', warnings: [{ code: 'unread_pictures', message: '1 picture was not read: slide 14', count: 1, locations: [{ kind: 'slide', value: '14' }] }] },
  { id: 'doc-2', name: 'דרישות אבטחה.pdf', type: 'pdf', sizeBytes: 2_726_297, status: 'ready', error: null, uploadedAt: '2026-12-21T08:40:00Z', warnings: [{ code: 'unread_pictures', message: '12 pictures were not read: page 1, page 2', count: 12, locations: ['1', '2', '3', '4', '5', '8', '9', '10', '11'].map((value) => ({ kind: 'page', value })) }] },
  { id: 'doc-3', name: 'Deployment Guide.docx', type: 'docx', sizeBytes: 1_153_433, status: 'ready', error: null, uploadedAt: '2026-12-22T11:05:00Z' },
  { id: 'doc-4', name: 'תקציב רבעון 4.xlsx', type: 'xlsx', sizeBytes: 419_430, status: 'ready', error: null, uploadedAt: '2026-12-23T14:30:00Z' },
  { id: 'doc-5', name: 'API Notes.md', type: 'md', sizeBytes: 18_432, status: 'ready', error: null, uploadedAt: '2026-12-24T07:55:00Z' },
  { id: 'doc-6', name: 'מדיניות סיסמאות.pdf', type: 'pdf', sizeBytes: 314_572, status: 'failed', error: 'password_protected', uploadedAt: '2026-12-24T10:20:00Z' },
]

export const seedMembers: Omit<Member, 'isMe'>[] = [
  { id: 'mem-1', email: 'dana@example.org', name: 'דנה לוי', role: 'owner' },
  { id: 'mem-2', email: 'omer@example.org', name: 'Omer Katz', role: 'admin' },
  { id: 'mem-3', email: 'noa@example.org', name: 'נועה בן-דוד', role: 'editor' },
  { id: 'mem-4', email: 'yossi@example.org', name: 'Yossi Mizrahi', role: 'member' },
  { id: 'mem-5', email: 'maya@example.org', name: null, role: 'member' },
]

export const seedCollections: Collection[] = [
  { id: 'col-1', name: 'צוות Hydra', description: 'ארכיטקטורה, פריסה ו-API', documentIds: ['doc-1', 'doc-3', 'doc-5'], createdAt: '2026-12-22T12:00:00Z' },
  { id: 'col-2', name: 'Security', description: '', documentIds: ['doc-1', 'doc-2'], createdAt: '2026-12-23T12:00:00Z' },
]

export const seedPassages: Omit<SearchHit, 'documentName' | 'score'>[] = [
  { documentId: 'doc-1', location: { kind: 'slide', value: '12' }, text: 'המערכת בנויה משלוש שכבות: ממשק, שירותים ונתונים. התקשורת בין השירותים מתבצעת דרך RabbitMQ.' },
  { documentId: 'doc-2', location: { kind: 'page', value: '4' }, text: 'כל המידע מוצפן במנוחה באמצעות AES-256 ובתעבורה באמצעות TLS 1.3 לפחות.' },
  { documentId: 'doc-3', location: { kind: 'page', value: '7' }, text: 'If health checks fail, the system performs an automatic rollback in under three minutes.' },
  { documentId: 'doc-4', location: { kind: 'sheet', value: 'סיכום' }, text: 'סך התקציב לרבעון 4: 240,000 ש"ח.\n\n| סעיף | תקציב | שינוי |\n|---|---|---|\n| שרתים | 150,000 | -5% |\n| הדרכה | 90,000 | +12% |' },
  { documentId: 'doc-5', location: { kind: 'section', value: 'API > Rate limits' }, text: 'The rate limit is 600 requests per minute for each API key.' },
]
