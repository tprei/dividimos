UPDATE public.groups
SET rotation_required_at = NULL
WHERE dm_closed_at IS NOT NULL
  AND rotation_required_at IS NOT NULL;
