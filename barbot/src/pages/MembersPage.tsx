import { Check, Trash2, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '../api/client'
import { ROLES, type Member, type NewMember, type Role } from '../api/types'
import { useApi } from '../api/useApi'
import { AddMemberDialog } from '../components/AddMemberDialog'
import { DeleteDialog } from '../components/DeleteDialog'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { allows, type Permission } from '../roles'

export function MembersPage() {
  const { t } = usePreferences()
  const { me } = useLogin()
  if (!me) return <p className="table-message">{t('loading')}</p>
  if (me.role === undefined) return <p className="table-message">{t('membersUnavailable')}</p>
  return <Members />
}

function Members() {
  const { t } = usePreferences()
  const { can, refresh } = useLogin()
  const { data: members, failed, reload, update } = useApi(api.listMembers)
  const [adding, setAdding] = useState(false)
  const [changing, setChanging] = useState<{ member: Member; role: Role } | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const roles = ROLES.filter((role) => role !== 'owner' || can('owners'))
  const owners = members?.filter(({ role }) => role === 'owner').length ?? 0

  async function add(details: NewMember) {
    const added = await api.addMember(details)
    update((current) => [...current.filter(({ id }) => id !== added.id), added])
    reload()
  }

  async function change({ id, isMe }: Member, role: Role) {
    const changed = await api.changeRole(id, role)
    update((current) => current.map((item) => (item.id === id ? changed : item)))
    reload()
    if (isMe) refresh()
  }

  async function remove({ id, isMe }: Member) {
    await api.removeMember(id)
    update((current) => current.filter((item) => item.id !== id))
    if (isMe) refresh()
    else reload()
  }

  const explain = (failure: unknown) => {
    const status = failure instanceof ApiError ? failure.status : 0
    return t(status === 409 ? 'lastOwner' : status === 403 ? 'notAllowed' : 'actionFailed')
  }

  return (
    <div className="documents">
      <div className="documents-heading">
        <p>{t(can('manage') ? 'membersIntro' : 'membersIntroReadOnly')}</p>
        {can('manage') && (
          <button className="button-primary" onClick={() => setAdding(true)} disabled={!members}>
            <UserPlus size={16} />
            {t('addMember')}
          </button>
        )}
      </div>

      {failed && <p className="alert" role="alert">{t('loadFailed')}</p>}
      {!members ? (
        !failed && <p className="table-message">{t('loading')}</p>
      ) : (
        <table className="documents-table members-table" aria-label={t('members')}>
          <thead>
            <tr>
              <th>{t('name')}</th>
              <th>{t('role')}</th>
              <th><span className="visually-hidden">{t('actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const onlyOwner = member.role === 'owner' && owners === 1
              const mayChange = can('manage') && (member.role !== 'owner' || can('owners'))
              return (
                <MemberRow
                  key={member.id}
                  member={member}
                  roles={mayChange && !onlyOwner ? roles : null}
                  onlyOwner={mayChange && onlyOwner}
                  onChange={(role) => setChanging({ member, role })}
                  onRemove={() => setRemoving(member)}
                />
              )
            })}
          </tbody>
        </table>
      )}

      <RoleTable />

      {adding && <AddMemberDialog roles={roles} onAdd={add} onClose={() => setAdding(false)} />}
      {changing && (
        <DeleteDialog
          harmless
          title={t('changeRoleTitle', { role: t(`role_${changing.role}`) })}
          name={nameOf(changing.member)}
          explanation={`${t(`roleHint_${changing.role}`)}${changing.member.isMe ? ` ${t('changeOwnRole')}` : ''}`}
          confirmLabel={t('changeRole')}
          explainFailure={explain}
          onConfirm={() => change(changing.member, changing.role)}
          onClose={() => setChanging(null)}
        />
      )}
      {removing && (
        <DeleteDialog
          title={t('removeMemberTitle')}
          name={nameOf(removing)}
          explanation={t(removing.isMe ? 'removeSelfExplanation' : 'removeMemberExplanation')}
          confirmLabel={t('remove')}
          explainFailure={explain}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  )
}

const nameOf = ({ name, email }: Member) => name ?? email

const initialsOf = (member: Member) =>
  nameOf(member)
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toUpperCase()

interface RowProps {
  member: Member
  /** The roles to choose from, or null when this person's role cannot be changed. */
  roles: readonly Role[] | null
  onlyOwner: boolean
  onChange: (role: Role) => void
  onRemove: () => void
}

function MemberRow({ member, roles, onlyOwner, onChange, onRemove }: RowProps) {
  const { t } = usePreferences()
  const { name, email, role, isMe } = member
  return (
    <tr>
      <td>
        <div className="name-cell">
          <span className={name ? 'initials' : 'initials waiting'} aria-hidden="true">{initialsOf(member)}</span>
          <span className="member-name">
            <span>
              {name ? <bdi>{name}</bdi> : t('notLoggedInYet')}
              {isMe && <small> ({t('you')})</small>}
            </span>
            <small><bdi dir="ltr">{email}</bdi></small>
          </span>
        </div>
      </td>
      <td>
        {roles ? (
          <select
            className="role-select"
            value={role}
            onChange={(event) => onChange(event.target.value as Role)}
            aria-label={t('roleOf', { name: nameOf(member) })}
          >
            {roles.map((value) => (
              <option key={value} value={value}>{t(`role_${value}`)}</option>
            ))}
          </select>
        ) : (
          <span className="role-name">{t(`role_${role}`)}</span>
        )}
        {onlyOwner && <small className="role-note">{t('lastOwner')}</small>}
      </td>
      <td>
        <div className="row-actions">
          {roles && (
            <button className="icon-button" onClick={onRemove} aria-label={t('removeFile', { name: nameOf(member) })} title={t('remove')}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

const rows: Permission[] = ['ask', 'documents', 'manage', 'owners']

/** So nobody has to guess what a role allows. */
function RoleTable() {
  const { t } = usePreferences()
  return (
    <section className="role-table">
      <h2 id="role-table">{t('whatRolesMayDo')}</h2>
      <div className="table-scroll">
        <table aria-labelledby="role-table">
          <thead>
            <tr>
              <td />
              {ROLES.map((role) => <th key={role} scope="col">{t(`role_${role}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((permission) => (
              <tr key={permission}>
                <th scope="row">{t(`may_${permission}`)}</th>
                {ROLES.map((role) => (
                  <td key={role}>
                    {allows(role, permission) ? <Check size={16} aria-label={t('yes')} role="img" /> : <span role="img" aria-label={t('no')}>–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
