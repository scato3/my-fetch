# 배포 가이드

[changesets](https://github.com/changesets/changesets)로 버전과 CHANGELOG를 관리하고, GitHub Actions에서 npm에 배포합니다.

## 1. 최초 설정

npm 토큰 대신 **trusted publishing(OIDC)**으로 배포합니다. 저장소에 비밀값을 둘 필요가 없고, 토큰 만료 문제도 없습니다.

1. npmjs.com → 패키지 `hsc-fetch` → **Settings** → **Trusted Publisher**에서 **GitHub Actions**를 선택합니다.
   - Organization or user: `scato3`
   - Repository: `my-fetch`
   - Workflow filename: `publish.yml`
2. GitHub 저장소 → Settings → Actions → General → Workflow permissions에서 **Read and write permissions**를 켭니다. 릴리스 커밋, 태그, GitHub Release를 만들 때 필요합니다.
3. (선택) 동작을 확인한 뒤 npm 패키지 Settings → Publishing access에서 "Require two-factor authentication and disallow tokens"를 켜고, GitHub의 `NPM_TOKEN` secret을 삭제합니다.

## 2. 변경 사항 기록

코드를 바꾼 PR에 changeset을 함께 넣습니다.

```bash
pnpm changeset
# 변경 종류(patch / minor / major)와 설명을 입력하면 .changeset/*.md 파일이 생깁니다.
```

changeset이 없는 PR은 배포되지 않습니다. 문서나 테스트만 바꾼 경우에는 넣지 않아도 됩니다.

## 3. 자동 배포 흐름 (`.github/workflows/publish.yml`)

- **PR**: type-check → 테스트(단위 + `node:http` 통합) → build → `test:package`(`npm pack` 결과를 임시 프로젝트에 설치한 뒤 패키지 이름으로 ESM import, CJS require, TypeScript 타입 검사)
- **develop에 push**: 위 검사가 통과하고 대기 중인 changeset이 있으면 아래 순서로 진행합니다.
  1. `changeset version`: package.json 버전과 CHANGELOG.md를 갱신합니다.
  2. `changeset publish`: npm에 배포합니다. `prepublishOnly`가 빌드와 `test:package`를 한 번 더 돌립니다.
  3. 릴리스 커밋(`chore: release vX.Y.Z [skip ci]`)과 태그를 push합니다.
  4. CHANGELOG의 해당 버전 섹션으로 GitHub Release를 만듭니다.

npm 배포가 실패하면 커밋이나 태그를 push하지 않으므로, 고친 뒤 다시 push하면 됩니다.

## 4. 로컬 확인

```bash
pnpm install
pnpm type-check
pnpm test
pnpm build
pnpm test:coverage  # 커버리지 리포트(coverage/)
pnpm test:package   # 패키지를 설치해서 import/require/타입 검사
npm pack --dry-run  # 배포에 포함될 파일 확인
```

## 5. 문제 해결

- **npm 배포가 `E404 Not Found - PUT`으로 실패**: 인증 문제입니다. Trusted Publisher 설정의 저장소 이름과 워크플로 파일명(`publish.yml`)이 정확한지 확인합니다.
- **같은 버전이 이미 있음**: changeset으로 버전을 올립니다.
- **push 실패**: Workflow permissions가 Read and write로 되어 있는지 확인합니다.
- **배포를 건너뛰고 싶을 때**: changeset 파일을 넣지 않으면 됩니다. 커밋 메시지에 `[skip ci]`를 넣으면 워크플로 자체가 실행되지 않습니다.
