import { serve } from 'inngest/next'
import { inngest } from '@/lib/inngest/client'
import { functions } from '@/lib/inngest/functions'

// Inngest calls this endpoint to run each step of our functions. Each step is
// its own short invocation, so no single request has to hold the whole pipeline.
export const maxDuration = 120

export const { GET, POST, PUT } = serve({ client: inngest, functions })
