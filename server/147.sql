ALTER TABLE memberships ADD COLUMN delegated_admin boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT delegated_admin_membership CHECK (NOT delegated_admin OR role='admin');
ALTER TABLE account_links DROP CONSTRAINT account_links_role_check,
  ADD CHECK (role IN ('editor','approver','administrator'));

CREATE OR REPLACE FUNCTION record_access_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE member uuid; org text; prior text; subsequent text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    member := OLD.user_id; org := OLD.org_id;
    prior := CASE WHEN OLD.delegated_admin THEN 'administrator' ELSE OLD.role END;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    member := NEW.user_id; org := NEW.org_id;
    subsequent := CASE WHEN NEW.delegated_admin THEN 'administrator' ELSE NEW.role END;
  END IF;
  IF prior IS DISTINCT FROM subsequent THEN
    INSERT INTO security_events(request_id,actor,org_id,action,resource,http_status,details)
    VALUES(coalesce(nullif(current_setting('cm.request_id',true),''),'database'),
      nullif(current_setting('cm.actor',true),'')::uuid,org,'membership.'||lower(TG_OP),member::text,200,
      jsonb_build_object('previousRole',prior,'role',subsequent));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER membership_audit ON memberships;
CREATE TRIGGER membership_audit AFTER INSERT OR UPDATE OF role,delegated_admin OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION record_access_change();
