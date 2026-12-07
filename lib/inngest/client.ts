import { EventSchemas, Inngest } from 'inngest'

// Typed event catalog: sending or handling an event with the wrong shape is a
// compile error, not a runtime surprise.
type Events = {
  'github/push.received': {
    data: { owner: string; repo: string; before: string; after: string }
  }
}

export const inngest = new Inngest({
  id: 'repomax',
  schemas: new EventSchemas().fromRecord<Events>(),
})
