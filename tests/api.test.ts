import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import JSZip from "jszip";
import { createApp } from "../server/app.ts";
import { type Db, DEMO_PASSWORD, openDb } from "../server/db.ts";

let db: Db;
let app: ReturnType<typeof createApp>;

/** A logged-in client: supertest agent keeps the session cookie. */
async function signIn(name: "alice" | "bob" | "carol") {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email: `${name}@demo.test`, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

beforeAll(async () => {
  db = await openDb({ memory: true });
  app = createApp(db);
});
afterAll(() => db.close());

describe("auth", () => {
  it("rejects a wrong password and unauthenticated API calls", async () => {
    await request(app).post("/api/auth/login").send({ email: "alice@demo.test", password: "nope" }).expect(401);
    await request(app).get("/api/documents").expect(401);
  });

  it("rejects a tampered session cookie", async () => {
    await request(app).get("/api/documents").set("Cookie", "session=1.9999999999.forged").expect(401);
  });
});

describe("documents", () => {
  it("creates, renames, saves and reopens a document with formatting intact", async () => {
    const alice = await signIn("alice");
    const { body: created } = await alice.post("/api/documents").send({}).expect(201);
    const id = created.document.id;
    expect(created.document).toMatchObject({ title: "Untitled document", role: "owner", version: 1 });

    await alice.patch(`/api/documents/${id}`).send({ title: "Q3 plan" }).expect(200);
    const html = "<h1>Plan</h1><p><strong>Bold</strong> <em>italic</em> <u>underline</u></p><ul><li><p>one</p></li></ul>";
    const saved = await alice.patch(`/api/documents/${id}`).send({ content: html, baseVersion: 1 }).expect(200);
    expect(saved.body.document.version).toBe(2);

    const reopened = await alice.get(`/api/documents/${id}`).expect(200);
    expect(reopened.body.document).toMatchObject({ title: "Q3 plan", content: html });
  });

  it("validates input", async () => {
    const alice = await signIn("alice");
    const { body } = await alice.post("/api/documents").send({}).expect(201);
    const id = body.document.id;
    await alice.patch(`/api/documents/${id}`).send({ title: "   " }).expect(400);
    await alice.patch(`/api/documents/${id}`).send({ content: "<p>x</p>" }).expect(400); // no baseVersion
    await alice.patch(`/api/documents/${id}`).send({}).expect(400);
    await alice.get("/api/documents/does-not-exist").expect(404);
  });

  it("strips script and unsupported markup before storing", async () => {
    const alice = await signIn("alice");
    const { body } = await alice.post("/api/documents").send({}).expect(201);
    const saved = await alice
      .patch(`/api/documents/${body.document.id}`)
      .send({ content: '<p onclick="x()">hi<script>alert(1)</script></p><img src=x onerror=y><a href="javascript:x">l</a>', baseVersion: 1 })
      .expect(200);
    expect(saved.body.document.content).toBe("<p>hi</p><a>l</a>");
  });

  it("refuses a stale save instead of silently overwriting", async () => {
    const alice = await signIn("alice");
    const bob = await signIn("bob");
    const { body } = await alice.post("/api/documents").send({}).expect(201);
    const id = body.document.id;
    await alice.put(`/api/documents/${id}/shares`).send({ email: "bob@demo.test", role: "editor" }).expect(200);

    await bob.patch(`/api/documents/${id}`).send({ content: "<p>bob</p>", baseVersion: 1 }).expect(200);
    const stale = await alice.patch(`/api/documents/${id}`).send({ content: "<p>alice</p>", baseVersion: 1 }).expect(409);
    expect(stale.body.current).toMatchObject({ content: "<p>bob</p>", version: 2, updatedBy: "Bob Chen" });
  });
});

describe("sharing", () => {
  it("enforces owner / editor / viewer / no-access on the server", async () => {
    const alice = await signIn("alice");
    const bob = await signIn("bob");
    const carol = await signIn("carol");
    const { body } = await alice.post("/api/documents").send({ title: "Roadmap" }).expect(201);
    const id = body.document.id;

    // Not shared yet: indistinguishable from a document that does not exist.
    await bob.get(`/api/documents/${id}`).expect(404);
    await bob.patch(`/api/documents/${id}`).send({ title: "hijack" }).expect(404);

    // Viewer can read but not write.
    await alice.put(`/api/documents/${id}/shares`).send({ email: "bob@demo.test", role: "viewer" }).expect(200);
    const asViewer = await bob.get(`/api/documents/${id}`).expect(200);
    expect(asViewer.body.document.role).toBe("viewer");
    expect(asViewer.body.shares).toBeUndefined(); // only the owner sees the access list
    await bob.patch(`/api/documents/${id}`).send({ content: "<p>x</p>", baseVersion: 1 }).expect(403);

    // Upgrading to editor allows writing, but not sharing or deleting.
    await alice.put(`/api/documents/${id}/shares`).send({ email: "bob@demo.test", role: "editor" }).expect(200);
    await bob.patch(`/api/documents/${id}`).send({ content: "<p>from bob</p>", baseVersion: 1 }).expect(200);
    await bob.put(`/api/documents/${id}/shares`).send({ email: "carol@demo.test", role: "viewer" }).expect(403);
    await bob.delete(`/api/documents/${id}`).expect(403);
    await carol.get(`/api/documents/${id}`).expect(404);

    // Lists separate owned from shared.
    const aliceList = await alice.get("/api/documents").expect(200);
    expect(aliceList.body.owned.find((d: { id: string }) => d.id === id)).toMatchObject({ sharedWith: 1 });
    const bobList = await bob.get("/api/documents").expect(200);
    expect(bobList.body.owned.find((d: { id: string }) => d.id === id)).toBeUndefined();
    expect(bobList.body.shared.find((d: { id: string }) => d.id === id)).toMatchObject({ role: "editor", ownerName: "Alice Rivera" });

    // Revoking removes access immediately.
    const me = await bob.get("/api/auth/me");
    await alice.delete(`/api/documents/${id}/shares/${me.body.user.id}`).expect(200);
    await bob.get(`/api/documents/${id}`).expect(404);
  });

  it("rejects sharing with an unknown user, an invalid role, or yourself", async () => {
    const alice = await signIn("alice");
    const { body } = await alice.post("/api/documents").send({}).expect(201);
    const url = `/api/documents/${body.document.id}/shares`;
    await alice.put(url).send({ email: "nobody@demo.test", role: "viewer" }).expect(404);
    await alice.put(url).send({ email: "bob@demo.test", role: "admin" }).expect(400);
    await alice.put(url).send({ email: "alice@demo.test", role: "editor" }).expect(400);
  });
});

describe("file import", () => {
  it("turns a Markdown file into a formatted document", async () => {
    const alice = await signIn("alice");
    const md = "# Notes\n\nSome **bold** text.\n\n- first\n- second\n";
    const res = await alice.post("/api/documents/import").attach("file", Buffer.from(md), "Meeting notes.md").expect(201);
    expect(res.body.document.title).toBe("Meeting notes");
    expect(res.body.document.content).toContain("<h1>Notes</h1>");
    expect(res.body.document.content).toContain("<strong>bold</strong>");
    expect(res.body.document.content).toContain("<li>first</li>");
  });

  it("turns a plain-text file into paragraphs and escapes markup", async () => {
    const alice = await signIn("alice");
    const res = await alice
      .post("/api/documents/import")
      .attach("file", Buffer.from("line one\nline two\n\n<b>second</b> paragraph"), "a.txt")
      .expect(201);
    expect(res.body.document.content).toBe("<p>line one<br />line two</p><p>&lt;b&gt;second&lt;/b&gt; paragraph</p>");
  });

  it("converts a .docx file", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Important</w:t></w:r><w:r><w:t xml:space="preserve"> details</w:t></w:r></w:p></w:body></w:document>`);
    const alice = await signIn("alice");
    const res = await alice
      .post("/api/documents/import")
      .attach("file", await zip.generateAsync({ type: "nodebuffer" }), "Report.docx")
      .expect(201);
    expect(res.body.document.content).toBe("<h1>Report</h1><p><strong>Important</strong> details</p>");
  });

  it("rejects unsupported, empty, fake and oversized files with a clear message", async () => {
    const alice = await signIn("alice");
    const post = (buf: Buffer, name: string) => alice.post("/api/documents/import").attach("file", buf, name);
    expect((await post(Buffer.from("%PDF-1.4"), "a.pdf").expect(400)).body.error).toMatch(/Unsupported file type/);
    await post(Buffer.from("not a zip"), "fake.docx").expect(400);
    await post(Buffer.from([0x68, 0x00, 0x69]), "binary.txt").expect(400);
    await post(Buffer.alloc(2 * 1024 * 1024 + 1, "a"), "big.txt").expect(413);
    await alice.post("/api/documents/import").expect(400);
  });
});
