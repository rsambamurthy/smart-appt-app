// Administration → Roles: roles bundle permissions; a person can hold several roles (as VendorGate).
import { baseApi } from './baseApi';

export interface PermissionItem { code: string; label: string; requires?: string[] }
export interface PermissionGroup { name: string; items: PermissionItem[] }
export interface RoleRow {
  id: string; key: string; name: string; description: string | null; permissions: string[]; approvals: string[];
  builtIn: boolean; alwaysKept: string[]; users: number;
}
export interface MyPermissions { permissions: string[]; approvals: string[]; groups: PermissionGroup[]; menuItems: Record<string, string>; approvalItems: Record<string, string> }
export interface RoleBody { name: string; description?: string | null; permissions: string[]; approvals?: string[] }

export const rolesApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getMyPermissions: builder.query<{ data: MyPermissions }, void>({
      query: () => '/system/permissions',
      providesTags: ['Permissions'],
    }),
    getRoles: builder.query<{ data: { roles: RoleRow[]; groups: PermissionGroup[]; approvals: { code: string; label: string }[] } }, void>({
      query: () => '/roles',
      providesTags: ['Role'],
    }),
    createRole: builder.mutation<unknown, RoleBody>({
      query: (body) => ({ url: '/roles', method: 'POST', body }),
      invalidatesTags: ['Role', 'Permissions'],
    }),
    updateRole: builder.mutation<unknown, { id: string } & Partial<RoleBody>>({
      query: ({ id, ...body }) => ({ url: `/roles/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Role', 'Permissions'],
    }),
    deleteRole: builder.mutation<unknown, string>({
      query: (id) => ({ url: `/roles/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Role'],
    }),
    getRoleAssignments: builder.query<{ data: Record<string, string[]> }, void>({
      query: () => '/roles/assignments',
      providesTags: ['Role'],
    }),
    setUserRoles: builder.mutation<{ data: { roleIds: string[]; main: string } }, { userId: string; roleIds: string[] }>({
      query: ({ userId, roleIds }) => ({ url: `/roles/users/${userId}`, method: 'PUT', body: { roleIds } }),
      invalidatesTags: ['Role', 'User', 'Permissions'],
    }),
  }),
});

export const {
  useGetMyPermissionsQuery, useGetRolesQuery, useCreateRoleMutation, useUpdateRoleMutation, useDeleteRoleMutation,
  useGetRoleAssignmentsQuery, useSetUserRolesMutation,
} = rolesApi;
