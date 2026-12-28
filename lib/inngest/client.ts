import { EventSchemas, Inngest } from 'inngest'

// Typed event catalog: sending or handling an event with the wrong shape is a
// compile error, not a runtime surprise. The github/* events come from the
// GitHub webhook (app/api/webhooks/github/route.ts), course/requested from
// app/api/course/route.ts.
type Events = {
  'github/push.received': {
    data: { owner: string; repo: string; before: string; after: string }
  }
  'github/pull_request.received': {
    data: { owner: string; repo: string; number: number; title: string; headSha: string; baseSha?: string }
  }
  'course/requested': {
    data: { owner: string; repo: string; sha: string }
  }
}

export const inngest = new Inngest({
  id: 'repomax',
  schemas: new EventSchemas().fromRecord<Events>(),
})
