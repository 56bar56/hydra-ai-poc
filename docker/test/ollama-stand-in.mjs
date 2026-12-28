// Answers like Ollama, without a model. Every text gets the same vector, and every question the same answer.
import { createServer } from 'node:http'

createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  if (request.url === '/api/embed') {
    const { input } = JSON.parse(body)
    const vector = Array.from({ length: 1024 }, (_, i) => (i ? 0.001 : 1))
    return response.end(JSON.stringify({ embeddings: input.map(() => vector) }))
  }
  if (request.url === '/v1/chat/completions') {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (data) => response.write(`data: ${JSON.stringify(data)}\n\n`)
    send({ choices: [{ index: 0, delta: { content: 'You get 18 vacation days [1].' } }] })
    send({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })
    return response.end('data: [DONE]\n\n')
  }
  response.end('Ollama is running')
}).listen(11434)
