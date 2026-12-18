import { Hono } from 'hono';
import { Ctx, Env, all, one, calToken, safeEqual, expId, icsFile, CalEvent } from './lib';

const app = new Hono<{ Bindings: Env; Variables: any }>();
async function events(c: Ctx, where: string, ...args: any[]): Promise<CalEvent[]> {
  const rows = await all(c, `SELECT b.id, b.participant_id, b.experiment_id, s.start, s.end, e.title, e.location FROM bookings b JOIN slots s ON s.id=b.slot_id JOIN experiments e ON e.id=b.experiment_id
    WHERE b.status IN ('booked','done') AND ${where} ORDER BY s.start`, ...args);
  return Promise.all(rows.map(async r => ({ uid: 'b' + r.id, start: r.start, end: r.end, title: `${r.title} – ${await expId(c.env, r.experiment_id, r.participant_id)}`, location: r.location,
    description: `Codice partecipante: ${await expId(c.env, r.experiment_id, r.participant_id)}` })));
}
app.get('/exp/:id/:file', async c => {
  const id = +c.req.param('id'), e = await one(c as Ctx, 'SELECT title FROM experiments WHERE id=?', id);
  if (!e || !(await safeEqual(c.req.param('file'), (await calToken(c.env, 'exp:' + id)) + '.ics'))) return c.notFound();
  return icsFile('SperimentiAmo – ' + e.title, await events(c as Ctx, 'b.experiment_id=?', id));
});
app.get('/all/:file', async c => {
  if (!(await safeEqual(c.req.param('file'), (await calToken(c.env, 'all')) + '.ics'))) return c.notFound();
  return icsFile('SperimentiAmo – tutte le sessioni', await events(c as Ctx, '1=1'));
});
export default app;
