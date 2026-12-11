# VinhUniGPT

**Vinh University knowledge assistant**

<!-- languages:start -->
<p align="center">
  <a href="../../README.md">Tiếng Việt</a> |
  <strong>English</strong>
</p>
<!-- languages:end -->

VinhUniGPT helps students, faculty and administrators look up university regulations and documents. The Web application supports Vietnamese, light and dark themes, and desktop and mobile layouts. The native iOS app uses the same accounts, library, conversations and model preferences.

The campus pilot serves Web and the API at `http://127.0.0.1:7091`. Qwen runs locally. Gemini is available to accounts and content approved by the administrator, subject to each account's consent. Auto applies the same policy. The handoff records the active build, approval scope, validation results and rollback steps. [Pilot handoff](../../VinhUniGPT_Ban_giao_1.0_FINAL.md) · [iPhone setup](../../mobile/README.md)

## Roles and search

- Students can chat with the assistant, browse the sources they may read, open citations and revisit their conversations.
- Faculty and staff can upload supported documents, track processing, edit draft metadata and submit material for review.
- Administrators manage accounts, roles, publication, access, AI policy and usage. Opening a citation, downloading an original and reading conversation history all require current access.

The frontend uses React and TypeScript. Flask and Starlette serve the API and its streams. PostgreSQL stores accounts, permissions and conversations. Celery and Redis support background processing. FAISS and Vietnamese keyword search support retrieval, and Tesseract can OCR scanned material with the configured language packs.

## Run and maintain

For an existing campus pilot, keep the deployed Compose configuration and data volumes. Use the handoff for operational commands. For a development checkout, see the project prerequisites and development commands. [Contribution guide](../../CONTRIBUTING.md) · [Data migration](../../MIGRATION.md)

VinhUniGPT is based on DocsGPT. [License](../../LICENSE) · [Notices](../../NOTICE)
