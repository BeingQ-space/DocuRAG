# DocuRAG web app

The Next.js frontend for DocuRAG. Setup, screenshots, and how it all fits together are in the [main README](../README.md).

```zsh
npm ci
npm run dev          # http://localhost:3000, expects the API at http://localhost:8000
npm run lint
npx tsc --noEmit
```

Set `NEXT_PUBLIC_API_URL` to use an API at a different address.
