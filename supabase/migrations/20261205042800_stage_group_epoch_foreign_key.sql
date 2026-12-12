SET lock_timeout = '5s';

ALTER TABLE public.groups
  ADD CONSTRAINT groups_current_epoch_fkey
    FOREIGN KEY (id, current_epoch) REFERENCES public.group_epochs(group_id, epoch)
    DEFERRABLE INITIALLY DEFERRED NOT VALID;
