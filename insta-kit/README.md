# insta-kit

인스타그램 같은 피드를 아무 웹사이트에 붙이는 파일 묶음이에요.
토큰 · 열쇠 · 서버 주소 · 개인 정보는 하나도 들어 있지 않아요. 저장하는 곳과 AI 반응은 붙이는 사이트에서 직접 연결해요.

| 파일 | 하는 일 |
|---|---|
| `insta-kit.js` | 기능 전부 (외부 라이브러리 없음) |
| `insta-kit.css` | 모양. 모든 규칙이 `.ik` 안에서만 적용돼서 사이트의 다른 스타일과 안 섞여요 |
| `index.html` | 바로 열어 볼 수 있는 예제 |

## 들어 있는 기능

- 홈: 스토리 줄(24시간 안에 올린 계정은 색 띠) · 게시물 목록
- 게시물: 사진 또는 글 게시물, 좋아요(사진 두 번 탭 하트 애니메이션), 댓글 수, 공유, 저장, 긴 글 '더 보기', 링크 자동 연결
- 댓글 창: 댓글 · 답글(답글의 답글도 한 줄로 묶임), 삭제
- 새 게시물: 사진(긴 변 1080px로 줄임) + 문구
- 프로필: 게시물/팔로워/팔로잉 숫자, 이름 · 카테고리 · 소개 · 링크 여러 개, 격자, '댓글 단 게시물' 탭, 프로필 편집 · 공유
- 알림: 남이 내 게시물에 단 좋아요 · 댓글, 내 댓글에 달린 답글 (오늘 / 이번 주 / 이전), 안 본 알림 빨간 점
- 게시물 메뉴: 글 복사 · 수정 · 삭제

## 붙이는 법

```html
<link rel="stylesheet" href="insta-kit.css">
<div id="feed" style="height: 100vh"></div>   <!-- 높이만 정해 주기 -->
<script src="insta-kit.js"></script>
<script>
  const feed = InstaKit.mount(document.getElementById('feed'), {
    me: 'me',
    accounts: {
      me:   { name: '나', handle: 'my.account' },
      luna: { name: '루나', handle: 'luna.moon', bio: '🌙', followers: 128, following: 42 }
    }
  });
</script>
```

## 옵션

| 이름 | 기본값 | 설명 |
|---|---|---|
| `me` | `'me'` | 지금 쓰는 사람의 계정 키 |
| `accounts` | `{}` | `{ 키: { name, handle, photo, bio, category, links, followers, following } }`. `photo`는 이미지 주소, `links`는 한 줄에 하나(`블로그 blog.example.com`) |
| `storage` | `InstaKit.localStore('insta-kit')` | `{ load(): Promise<data>, save(data): Promise }`. 아래 '저장' 참고 |
| `uploadImage` | 사진을 data URL로 | `(file) => Promise<이미지 주소>` |
| `title` | `'피드'` | 홈 왼쪽 위 글자 |
| `ai` | `{}` | 아래 'AI 연결' 참고 |
| `onMessage` | 없음 | `(계정 키) => {}`. 넣으면 남의 프로필에 '메시지' 버튼이 생겨요 |
| `onChange` | 없음 | `(data) => {}`. 저장할 때마다 불려요 |

## 저장

기본은 이 브라우저의 `localStorage`라서 **그 기기에서만** 보이고, 사진을 많이 올리면 5MB쯤에서 꽉 차요.
여러 기기에서 같이 보려면 저장 방법을 바꿔 주세요.

```js
storage: {
  load: () => fetch('/api/feed').then(r => r.ok ? r.json() : null),
  save: (data) => fetch('/api/feed', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
},
uploadImage: async (file) => {
  const fd = new FormData(); fd.append('file', file);
  const r = await fetch('/api/upload', { method: 'POST', body: fd });
  return (await r.json()).url;
}
```

저장되는 모양:

```js
{
  posts: [{ id, by, at, text, img?, likes: ['me'], likeAt: { me: '…' }, saved: ['me'],
            comments: [{ id, by, text, at, to? }] }],   // to = 답글 단 댓글 id
  accounts: { me: { … } },                               // 프로필 편집으로 바꾼 값
  actSeen: '…'                                           // 알림 어디까지 봤는지
}
```

## AI 연결 (캐릭터가 좋아요 · 댓글 · 게시물)

함수를 넣으면 알맞은 때에 불러 줘요. 기다리는 동안 '보는 중…'이 떠요. 마지막 인자 `kit`으로 피드를 바꿔요.

```js
ai: {
  onPost:    async (post, kit) => { … },            // 내가 게시물을 올린 뒤
  onComment: async (post, comment, kit) => { … },   // 내가 댓글을 단 뒤
  onAskPost: async (kit) => { … },                  // 위 ☆ 버튼 (넣으면 보여요)
  askLabel: '게시물 부탁하기'
}
```

**AI 열쇠(API 키)는 절대 이 파일이나 브라우저 코드에 넣지 마세요.** 페이지를 연 누구나 볼 수 있어요.
내 서버(또는 서버리스 함수)에 열쇠를 두고, 브라우저는 그 서버에만 요청해요.

```js
onComment: async (post, comment, kit) => {
  const r = await fetch('/api/feed-reply', {          // 내 서버. 서버가 AI를 부르고 답만 돌려줌
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ post, comment })
  });
  const { text } = await r.json();
  if (text) await kit.addComment(post.id, { by: 'luna', text, to: comment.id });
}
```

## `kit` / `mount()`가 돌려주는 것

| 함수 | 설명 |
|---|---|
| `addPost({ by, text, img? })` | 게시물 올리기 → 만든 게시물 |
| `addComment(postId, { by, text, to? })` | 댓글 · 답글 |
| `like(postId, by, on = true)` | 좋아요 / 취소 |
| `removePost(postId)` | 삭제 |
| `setAccount(key, { … })` | 프로필 바꾸기 |
| `account(key)` · `data()` · `me()` | 지금 값 읽기 |
| `open({ p: 'prof', who })` · `open({ p: 'post', id })` · `open({ p: 'act' })` · `open()` | 화면 이동 |
| `setBusy(true, '올리는 중…')` · `toast('글')` · `render()` · `reload()` | 표시 |
| `ready` | 처음 불러오기가 끝나면 풀리는 Promise |

## 색 바꾸기

`.ik`의 CSS 변수만 바꾸면 돼요.

```css
#feed.ik { --ik-blue: #7a4dff; --ik-red: #ff2d6f; --ik-bg: #fff; --ik-fg: #111; }
```

## 친구 코드 (insta-friends.js) — 선택

코드를 주고받은 사람끼리 서로의 피드를 보고 좋아요 · 댓글을 주고받아요. t · cotalk 사이트와도 서로 친구가 돼요.

```html
<script src="insta-kit.js"></script>
<script src="insta-friends.js"></script>
<script>
  InstaKit.mount(el, { /* ... */ plugins: [InstaFriends({ repo: '아이디/저장소' })] });
</script>
```

1. **공개(public) GitHub 저장소**를 하나 만들어요 (친구가 내 공유 파일을 읽어야 해서).
2. GitHub → Settings → Developer settings → Fine-grained token → 그 저장소만, **Contents: Read and write**.
3. 사이트에서 피드 → 친구 버튼 → **GitHub 연결**에 토큰을 넣어요. 이 기기에만 저장돼요. **코드에는 절대 넣지 마세요.**
4. '친구에게 보여 주기'를 켜고 `FEED1.…` 코드를 친구에게 보내요. 친구 코드를 받으면 '친구 추가'에 붙여 넣어요.

- 공유 파일 `data/share/feed.enc` 와 사진은 공유 열쇠로 잠겨서, 코드를 받은 사람만 열 수 있어요.
- 친구가 내 게시물에 댓글을 달면 `ai.onFriendComment(post, comment, kit)` 가 불려요 (캐릭터가 답하게 할 때).
- 사이트 주소가 github.io 가 아니면 `InstaFriends({ repo, site: 'https://내사이트/' })` 로 알려 주세요 (팔로우 요청 링크용).
