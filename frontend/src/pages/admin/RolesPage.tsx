import { useMemo, useState } from 'react';
import { PermissionPicker, RoleCard } from '@integrata/ui';
import '@integrata/ui/roles.css';
import Layout from '../../components/organisms/Layout';
import PageSubHeader from '../../components/molecules/PageSubHeader';
import {
  type PermissionGroup, type RoleRow, useCreateRoleMutation, useDeleteRoleMutation, useGetRolesQuery, useUpdateRoleMutation,
} from '../../store/api/rolesApi';

/**
 * Administration → Roles, as in VendorGate and Quayly: roles bundle permissions, a person can hold several roles
 * (Manage Users), and approval levels ("Approves expenses") are set on roles. The cards, the permission picker and
 * the role picker are the Integrata UI kit's, shared by every product.
 */
const errorText = (e: unknown, fallback: string) => (e as { data?: { error?: string; message?: string } })?.data?.error
  ?? (e as { data?: { message?: string } })?.data?.message ?? fallback;

export default function RolesPage() {
  const { data, isLoading } = useGetRolesQuery();
  const [remove] = useDeleteRoleMutation();
  const [editing, setEditing] = useState<RoleRow | 'new' | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const roles = data?.data.roles ?? [];
  const groups = data?.data.groups ?? [];
  const approvals = data?.data.approvals ?? [];
  const labels = useMemo(() => new Map(groups.flatMap((g) => g.items.map((i) => [i.code, i.label] as const))), [groups]);
  const labelOf = (c: string) => labels.get(c) ?? c;

  const del = async (r: RoleRow) => {
    if (!window.confirm(`Delete the ${r.name} role?`)) return;
    try { await remove(r.id).unwrap(); setFlash({ ok: true, text: `${r.name} deleted` }); }
    catch (e) { setFlash({ ok: false, text: errorText(e, 'Could not delete the role.') }); }
  };

  return (
    <Layout>
      <PageSubHeader crumbs={[{ label: 'Administration' }, { label: 'Roles' }]} />
      <div style={{ padding: '1.5rem 2rem', maxWidth: 1180 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 16 }}>
          <p style={{ margin: 0, color: '#64748b', fontSize: 13.5, maxWidth: 720 }}>
            Roles bundle permissions. A person can hold several roles (Manage Users) and gets everything any of them allows;
            the server checks the same permissions on every action. Approval levels are set on roles, so everyone holding a
            role can approve at that level.
          </p>
          <button className="btn btn-primary" onClick={() => setEditing('new')}>+ New role</button>
        </div>
        {flash && (
          <div style={{ padding: '0.6rem 1rem', borderRadius: 6, marginBottom: 14, fontSize: 13,
            background: flash.ok ? '#f0fdf4' : '#fef2f2', border: `1px solid ${flash.ok ? '#86efac' : '#fca5a5'}`, color: flash.ok ? '#166534' : '#991b1b' }}>
            {flash.text}
          </div>
        )}
        {isLoading ? <div style={{ color: '#94a3b8' }}>Loading…</div> : (
          <div className="ig-role-grid">
            {roles.map((r) => (
              <RoleCard key={r.id} role={r} labelOf={labelOf}
                note={r.approvals.length ? <><b>Approves:</b> {r.approvals.map((a) => approvals.find((x) => x.code === a)?.label ?? a).join(', ')}</> : undefined}
                actions={<>
                  <button className="btn btn-secondary" onClick={() => setEditing(r)}>Edit</button>
                  {!r.builtIn && <button className="btn btn-secondary" onClick={() => del(r)}>Delete</button>}
                </>} />
            ))}
          </div>
        )}
      </div>
      {editing && (
        <RoleModal role={editing === 'new' ? null : editing} groups={groups} approvals={approvals}
          onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setFlash({ ok: true, text }); }} />
      )}
    </Layout>
  );
}

function RoleModal({ role, groups, approvals, onClose, onSaved }: {
  role: RoleRow | null; groups: PermissionGroup[]; approvals: { code: string; label: string }[];
  onClose: () => void; onSaved: (text: string) => void;
}) {
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const [appr, setAppr] = useState<string[]>(role?.approvals ?? []);
  const [error, setError] = useState('');
  const [create, c] = useCreateRoleMutation();
  const [update, u] = useUpdateRoleMutation();
  const busy = c.isLoading || u.isLoading;

  const save = async () => {
    setError('');
    const body = { name: name.trim(), description: description.trim() || null, permissions: perms, approvals: appr };
    try {
      if (role) await update({ id: role.id, ...body }).unwrap(); else await create(body).unwrap();
      onSaved(`${body.name} saved. It applies on each person's next action.`);
    } catch (e) { setError(errorText(e, 'Could not save the role.')); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={role ? `Edit ${role.name}` : 'New role'}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 }}>
      <div style={{ background: '#fff', borderRadius: 12, width: '100%', maxWidth: 980, maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{role ? `Edit ${role.name}` : 'New role'}</h3>
          <button className="btn btn-secondary" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div style={{ padding: 18, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && <div style={{ color: '#991b1b', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 6, padding: '8px 12px', fontSize: 13 }}>{error}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: '#475569' }}>Name
              <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: '#475569' }}>Description
              <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
          {role?.alwaysKept.length ? (
            <p style={{ margin: 0, fontSize: 12.5, color: '#64748b' }}>The {role.name} role always keeps “Users, residents and roles”, so the association can never lock itself out.</p>
          ) : null}
          <PermissionPicker groups={groups} value={perms} onChange={setPerms} />
          {approvals.length > 0 && (
            <fieldset className="ig-perm-group">
              <legend>Approvals</legend>
              {approvals.map((a) => (
                <label key={a.code} className="ig-check">
                  <input type="checkbox" checked={appr.includes(a.code)}
                    onChange={(e) => setAppr((x) => (e.target.checked ? [...x, a.code] : x.filter((y) => y !== a.code)))} />
                  <span className="ig-check-label">{a.label}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <div style={{ padding: '12px 18px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || name.trim().length < 2} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
