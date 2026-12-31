CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_owner_identity" ON "documents" USING btree ("user_id","id");--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"content_text" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	CONSTRAINT "chunk_bounds" CHECK ("document_chunks"."chunk_index" >= 0 and length("document_chunks"."content_text") between 1 and 600)
);
--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "chunk_owner_document" FOREIGN KEY ("user_id","document_id") REFERENCES "public"."documents"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chunk_position" ON "document_chunks" USING btree ("user_id","document_id","chunk_index");--> statement-breakpoint
CREATE INDEX "chunk_cosine" ON "document_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE document_chunks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY chunk_tenant ON document_chunks
 USING (user_id = NULLIF(current_setting('spendwise.user_id', true), '')::uuid)
 WITH CHECK (user_id = NULLIF(current_setting('spendwise.user_id', true), '')::uuid);
