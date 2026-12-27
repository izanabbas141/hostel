/**
 * Shows the words of the first website: room types, facilities and questions. Usage: npm run website:first
 * The owner can change or hide each one on the Website page. Entries the owner has already changed or published are left alone.
 * It adds no price, address, phone number, review or policy: where only the office knows, the answer says so.
 */
import { pathToFileURL } from 'node:url';
import { readConfig } from '../config.ts';
import { openDb, type Db, type Row } from '../db/connection.ts';
import { audit, SYSTEM } from '../lib/audit.ts';
import { createBackup } from '../lib/backup.ts';

const TYPES: Record<string, string[]> = {
  'Single Room': ['Private room', 'Comfortable bed', 'Study table', 'Wardrobe', 'Wi-Fi', 'Power backup'], 'Shared Room': ['Shared accommodation', 'Comfortable beds', 'Study area', 'Wardrobe', 'Wi-Fi', 'Common facilities'], 'Premium Room': ['Spacious room', 'Premium furniture', 'Study or work area', 'Wardrobe', 'Wi-Fi', 'Additional comfort'],
  'Studio Flat': ['Private living space', 'Bedroom area', 'Kitchen', 'Bathroom', 'Wi-Fi', 'Furnished options'], '1-Bed Flat': ['Bedroom', 'Living area', 'Kitchen', 'Bathroom', 'Furnished options', 'Parking'], '2-Bed Flat': ['Two bedrooms', 'Living room', 'Kitchen', 'Bathroom', 'Spacious layout', 'Parking'],
};
const FACILITIES: [string, string][] = [
  ['24/7 security', 'A security-focused environment for residents.'], ['High-speed Wi-Fi', 'Stay connected for study, work and entertainment.'], ['Furnished rooms', 'Practical furniture for comfortable daily living.'], ['Power backup', 'Keep essential routines running during outages.'],
  ['Regular cleaning', 'Well-maintained spaces for everyday comfort.'], ['Parking', 'Subject to availability.'], ['Dining area', 'A practical space for meals and social time.'], ['Common spaces', 'Useful areas to relax, connect and unwind.'],
  ['Maintenance support', 'A clear route for accommodation-related support.'], ['Study areas', 'Spaces designed with student routines in mind.'], ['Flexible living', 'Accommodation options for different lifestyles.'], ['Islamabad location', 'Conveniently positioned within Islamabad.'],
];
const QUESTIONS: [string, string][] = [
  ['What types of hostel rooms are available?', 'Single, shared and premium rooms. You can see each one on this page.'], ['Do you offer private rooms?', 'Yes. The single room is a private room.'], ['Do you offer shared rooms?', 'Yes. Ask the office how many people share each room.'],
  ['Are flats available?', 'We have studio, one-bedroom and two-bedroom flats. Ask the office which ones are free.'], ['Is Wi-Fi available?', 'Yes, Wi-Fi is one of our facilities.'], ['Is electricity backup available?', 'Yes, power backup is one of our facilities. Ask the office what it covers.'],
  ['Is parking available?', 'Parking is subject to availability. Tell us if you need a space.'], ['Are meals available?', 'There is a dining area. Ask the office about meals and their cost.'], ['Who can stay at the hostel?', 'The hostel is for boys, students and working professionals.'],
  ['How can I book a room?', 'Send a visit request on this page. The office will call you, and you can see the room before you decide.'], ['What documents are required?', 'The office will tell you which documents to bring.'], ['What are the hostel rules?', 'The office will explain the rules before you move in.'],
  ['Can I schedule a visit?', 'Yes. Choose a day in the request form and we will call you to agree on a time.'], ['How can I check current availability?', 'Send a request or ask the office. They will tell you what is free now.'],
];

export function showFirstWebsite(db: Db) {
  const log = (action: 'create' | 'update', id: number, before: Row | null, after: Row) => audit(db, SYSTEM, action, 'website', id, before, after);
  return db.tx(() => {
    let shown = 0;
    // Setup wrote these drafts. A price or a changed description means the owner has started on them.
    for (const [name, features] of Object.entries(TYPES)) {
      const x = db.one<Row>('SELECT * FROM site_types WHERE name=? AND published=0 AND price IS NULL', name);
      if (!x) continue;
      const after = { features: features.join('\n'), published: 1 };
      db.run('UPDATE site_types SET features=?,published=1 WHERE id=?', after.features, x.id); log('update', x.id, x, after); shown++;
    }
    for (const [kind, list] of [['facility', FACILITIES], ['faq', QUESTIONS]] as const) for (const [i, [title, body]] of list.entries()) {
      const x = db.one<Row>('SELECT * FROM site_items WHERE kind=? AND title=?', kind, title);
      if (x?.published) continue;
      if (x) { const after = { body: x.body || body, published: 1 }; db.run('UPDATE site_items SET body=?,published=1 WHERE id=?', after.body, x.id); log('update', x.id, x, after); }
      else { const row = { kind, title, body, published: 1, sort: i + 1 }, { id } = db.run('INSERT INTO site_items(kind,title,body,published,sort) VALUES(?,?,?,1,?)', kind, title, body, i + 1); log('create', id, null, row); }
      shown++;
    }
    return shown;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) try {
  const config = readConfig(), db = openDb(config.dataDir);
  console.log(`Backup made and checked: ${createBackup(db, config, 'before-website').file}`);
  console.log(`${showFirstWebsite(db)} entries are now on the website. Change or hide them on the Website page.`);
  db.close();
} catch (e) { console.error(`\nNothing was changed: ${(e as Error).message}\n`); process.exit(1); }
