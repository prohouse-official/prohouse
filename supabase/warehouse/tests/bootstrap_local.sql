-- LOCAL PGLITE ONLY. Minimal production-shaped prerequisites; never run on production.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.employees(id text PRIMARY KEY,name text NOT NULL,pin text NOT NULL,role text NOT NULL,active boolean DEFAULT true);
CREATE TABLE public.sessions(token text PRIMARY KEY,employee_id text REFERENCES employees(id),expires_at timestamptz NOT NULL);
CREATE TABLE public.purchase_invoices(id text PRIMARY KEY,kind text DEFAULT 'invoice',status text DEFAULT 'pending',invoice_date date,invoice_no text,supplier text,lines jsonb NOT NULL DEFAULT '[]',total numeric,vat numeric);
GRANT SELECT ON public.employees,public.sessions,public.purchase_invoices TO service_role;
