import { ActionSheetActionCreators } from '@valenced/discord/actions';
import { Design } from '@valenced/discord/design';
import { Stores } from '@valenced/discord/flux';
import { getModules } from '@valenced/modules/finders';
import { withProps } from '@valenced/modules/finders/filters';
import { before } from '@valenced/patcher';
import type { PluginSettingsComponent } from '@valenced/plugins/types';
import {
  Children,
  type ComponentProps,
  type ElementType,
  type ReactElement,
  type ReactNode,
  cloneElement,
  isValidElement,
  useState,
} from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

interface Category {
  id: string;
  name: string;
  color: string;
  channelIds: string[];
  collapsed: boolean;
  pinned: boolean;
}

interface Storage {
  categories: Category[];
}

interface CategoryHeaderItem {
  __dmCategoryHeader: true;
  category: Category;
}

interface RuntimeListProps {
  data?: readonly unknown[];
  renderItem?: (info: { item: unknown; index: number }) => ReactNode;
  keyExtractor?: (item: unknown, index: number) => string;
  getItemType?: (item: unknown, index: number) => string | number | undefined;
  extraData?: unknown;
}

interface PrivateChannelStores {
  PrivateChannelSortStore?: {
    getPrivateChannelIds(): string[];
  };
  ChannelStore?: {
    getSortedPrivateChannels?(): Array<{ id?: string }>;
  };
}

interface ActionSheetTreeProps {
  children?: ReactNode;
}

interface LazyActionSheet {
  default: (props: unknown) => ReactNode;
  [key: string]: unknown;
}

const COLORS = [
  '#8B5CF6',
  '#EC4899',
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#22C55E',
  '#14B8A6',
  '#3B82F6',
  '#6366F1',
  '#64748B',
  '#A1A1AA',
  '#FFFFFF',
];
let storage: ComponentProps<
  PluginSettingsComponent<{ jsonStorage: Storage }>
>['api']['jsonStorage'];
let reportError: (error: unknown) => void = (error) => console.error(error);
let unpatch: (() => boolean) | undefined;
const unpatchListHooks: Array<() => boolean> = [];
let unpatchDMMenu: (() => void) | undefined;
let writeQueue = Promise.resolve();
let categoryIdCounter = 0;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function privateChannelIds() {
  const stores = Stores as unknown as PrivateChannelStores;
  const ids = new Set<string>();
  for (const id of stores.PrivateChannelSortStore?.getPrivateChannelIds() ?? [])
    if (typeof id === 'string') ids.add(id);
  for (const channel of stores.ChannelStore?.getSortedPrivateChannels?.() ?? [])
    if (typeof channel.id === 'string') ids.add(channel.id);
  return ids;
}

function itemChannelId(item: unknown) {
  if (typeof item === 'string') return item;
  if (!isObject(item)) return undefined;
  if (typeof item.id === 'string') return item.id;
  if (typeof item.channelId === 'string') return item.channelId;
  if (typeof item.channel_id === 'string') return item.channel_id;
  if (isObject(item.channel) && typeof item.channel.id === 'string') return item.channel.id;
  return undefined;
}

function dmChannelId(item: unknown, privateIds: Set<string>) {
  const id = itemChannelId(item);
  return id && privateIds.has(id) ? id : undefined;
}

function looksLikeDMList(data: readonly unknown[], privateIds: Set<string>) {
  const itemsWithIds = data.filter(itemChannelId);
  if (!itemsWithIds.length || privateIds.size === 0) return false;
  return itemsWithIds.some((item) => dmChannelId(item, privateIds));
}

function isCategoryHeader(item: unknown): item is CategoryHeaderItem {
  return isObject(item) && item.__dmCategoryHeader === true && isObject(item.category);
}

function readCategories(value: unknown): Category[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (category): category is Category =>
      isObject(category) &&
      typeof category.id === 'string' &&
      typeof category.name === 'string' &&
      typeof category.color === 'string' &&
      Array.isArray(category.channelIds) &&
      category.channelIds.every((id) => typeof id === 'string') &&
      typeof category.collapsed === 'boolean' &&
      typeof category.pinned === 'boolean'
  );
}

function categoryListData(
  data: readonly unknown[],
  categories: Category[],
  privateIds: Set<string>
) {
  const ordered = [...categories].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const assigned = new Set(ordered.flatMap((category) => category.channelIds));
  const result: Array<unknown | CategoryHeaderItem> = [];

  for (const category of ordered) {
    result.push({ __dmCategoryHeader: true, category });
    if (category.collapsed) continue;
    for (const item of data) {
      const channelId = dmChannelId(item, privateIds);
      if (channelId && category.channelIds.includes(channelId)) result.push(item);
    }
  }

  for (const item of data) {
    const channelId = dmChannelId(item, privateIds);
    if (!channelId || !assigned.has(channelId)) result.push(item);
  }
  return result;
}

function saveCategories(change: (categories: Category[]) => Category[]) {
  const write = async () => {
    const current = await storage.get();
    await storage.set({ categories: change(current.categories ?? []) }, true);
  };
  writeQueue = writeQueue.then(write, write);
  void writeQueue.catch(reportError);
}

function assignChannel(channelId: string, categoryId: string | null) {
  saveCategories((categories) =>
    categories.map((category) => ({
      ...category,
      channelIds:
        categoryId === category.id
          ? [...new Set([...category.channelIds, channelId])]
          : category.channelIds.filter((id) => id !== channelId),
    }))
  );
}

function channelIdFrom(value: unknown) {
  if (!isObject(value)) return undefined;
  const channel = value.channel;
  if (typeof channel === 'string') return channel;
  if (isObject(channel) && typeof channel.id === 'string') return channel.id;
  if (isObject(value.privateChannel) && typeof value.privateChannel.id === 'string')
    return value.privateChannel.id;
  if (isObject(value.channel) && typeof value.channel.channelId === 'string')
    return value.channel.channelId;
  if (typeof value.id === 'string' && privateChannelIds().has(value.id)) return value.id;
  if (typeof value.channelId === 'string') return value.channelId;
  if (typeof value.channel_id === 'string') return value.channel_id;
  return undefined;
}

function appendCategoryActions(tree: ReactNode, channelId: string, sheetKey: string): ReactNode {
  const categories = readCategories(storage.cache?.categories);
  if (!categories.length) return tree;

  const currentCategory = categories.find((category) => category.channelIds.includes(channelId));
  const rows = [
    ...categories.map((category) => ({
      key: category.id,
      label: `Mover para ${category.name}`,
      action: () => assignChannel(channelId, category.id),
    })),
    ...(currentCategory
      ? [
          {
            key: 'remove',
            label: 'Remover das categorias',
            action: () => assignChannel(channelId, null),
          },
        ]
      : []),
  ];
  let inserted = false;

  function walk(node: ReactNode): ReactNode {
    if (inserted) return node;
    if (Array.isArray(node)) return node.map(walk);
    if (!isValidElement<ActionSheetTreeProps>(node)) return node;
    if (node.type === Design.ActionSheet) {
      inserted = true;
      const group = (
        <Design.ActionSheetRow.Group key="dm-categories-menu" title="Categorias de DMs">
          {rows.map((row) => (
            <Design.ActionSheetRow
              key={row.key}
              label={row.label}
              onPress={() => {
                ActionSheetActionCreators.hideActionSheet(sheetKey);
                row.action();
              }}
            />
          ))}
        </Design.ActionSheetRow.Group>
      );
      return cloneElement(node, {
        children: [...Children.toArray(node.props.children), group],
      });
    }

    const children = walk(node.props.children);
    return inserted ? cloneElement(node, { children }) : node;
  }

  return walk(tree);
}

function installDMActionMenu() {
  unpatchDMMenu = before(ActionSheetActionCreators, 'openLazy', (args) => {
    const [promise, key, context] = args as unknown as [Promise<LazyActionSheet>, string, unknown];
    if (
      !/^(?:DM|DirectMessage|PrivateChannel).*LongPress.*(?:ActionSheet|Sheet|Menu)?$/i.test(key) &&
      !/^(?:DM|DirectMessage|PrivateChannel).*?(?:ActionSheet|Sheet|Menu)$/i.test(key)
    )
      return args;
    if (!promise?.then) return args;

    const channelId = channelIdFrom(context);
    if (!channelId) return args;

    args[0] = promise.then((module) => {
      const Original = module.default;
      if (typeof Original !== 'function') return module;
      return {
        ...module,
        default: function DmCategoryActionSheet(props: unknown) {
          const tree = Original(props);
          const currentChannelId = channelIdFrom(props) ?? channelIdFrom(context) ?? channelId;
          try {
            return appendCategoryActions(tree, currentChannelId, key);
          } catch (error) {
            reportError(error);
            return tree;
          }
        },
      };
    }) as (typeof args)[0];
    return args;
  });
}

function CategoryHeader({ category }: { category: Category }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${category.collapsed ? 'Expandir' : 'Recolher'} ${category.name}`}
      onPress={() =>
        saveCategories((categories) =>
          categories.map((item) =>
            item.id === category.id ? { ...item, collapsed: !item.collapsed } : item
          )
        )
      }
      style={{
        minHeight: 40,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#1E1F22',
      }}
    >
      <View style={{ width: 4, height: 20, borderRadius: 2, backgroundColor: category.color }} />
      <Text style={{ color: category.color, fontWeight: '700', marginLeft: 10, flex: 1 }}>
        {category.collapsed ? '›' : '⌄'} {category.name}
      </Text>
      <Text style={{ color: '#949BA4', fontSize: 12 }}>{category.channelIds.length}</Text>
    </Pressable>
  );
}

function EnhancedList({ element }: { element: ReactElement<RuntimeListProps> }) {
  const saved = storage.use();
  const props = element.props;
  const data = props.data;
  const renderItem = props.renderItem;
  const categories = readCategories(saved?.categories);
  if (!data || !renderItem) return element;

  const privateIds = privateChannelIds();
  const transformed = categoryListData(data, categories, privateIds);
  const originalIndexByChannelId = new Map<string, number>();
  data.forEach((item, index) => {
    const channelId = dmChannelId(item, privateIds);
    if (channelId) originalIndexByChannelId.set(channelId, index);
  });
  const originalIndex = (item: unknown, fallback: number) => {
    const channelId = dmChannelId(item, privateIds);
    return channelId ? (originalIndexByChannelId.get(channelId) ?? fallback) : fallback;
  };
  const patchedRenderItem: NonNullable<RuntimeListProps['renderItem']> = (info) => {
    if (isCategoryHeader(info.item)) return <CategoryHeader category={info.item.category} />;

    return renderItem({ ...info, index: originalIndex(info.item, info.index) });
  };

  return (
    <>
      {cloneElement(element, {
        data: transformed,
        renderItem: patchedRenderItem,
        keyExtractor: (item, index) =>
          isCategoryHeader(item)
            ? `dm-category-${item.category.id}`
            : (props.keyExtractor?.(item, originalIndex(item, index)) ??
              itemChannelId(item) ??
              `dm-category-row-${index}`),
        getItemType: (item, index) =>
          isCategoryHeader(item)
            ? 'dm-category-header'
            : props.getItemType?.(item, originalIndex(item, index)),
        extraData: `${props.extraData ?? ''}:${categories
          .map((category) => `${category.id}:${category.collapsed}:${category.channelIds.length}`)
          .join('|')}`,
      })}
    </>
  );
}

function Settings({
  api: { jsonStorage },
}: ComponentProps<PluginSettingsComponent<{ jsonStorage: Storage }>>) {
  const saved = jsonStorage.use();
  const categories = readCategories(saved?.categories);
  const [name, setName] = useState('');
  const [draftNames, setDraftNames] = useState<Record<string, string>>({});
  const [color, setColor] = useState(COLORS[0]);

  const addCategory = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    saveCategories((current) => [
      ...current,
      {
        id: `category-${Date.now()}-${categoryIdCounter++}`,
        name: trimmed,
        color,
        channelIds: [],
        collapsed: false,
        pinned: false,
      },
    ]);
    setName('');
  };

  const toggleCategory = (id: string, key: 'pinned' | 'collapsed') =>
    saveCategories((current) =>
      current.map((category) =>
        category.id === id ? { ...category, [key]: !category[key] } : category
      )
    );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 36 }}>
      <Text style={{ color: '#F2F3F5', fontSize: 18, fontWeight: '700', marginBottom: 8 }}>
        Categorias de DMs
      </Text>
      <Text style={{ color: '#B5BAC1', marginBottom: 14 }}>
        Toque e segure uma conversa na lista de DMs para movê-la. Toque no cabeçalho para recolher a
        categoria.
      </Text>
      <Text style={{ color: '#F0B232', fontSize: 12, marginBottom: 14 }}>
        Integração experimental: depende do menu interno de DMs e da lista usar FlashList com itens
        reconhecidos pelo PrivateChannelSortStore.
      </Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Nome da categoria"
        placeholderTextColor="#949BA4"
        style={{
          color: '#F2F3F5',
          backgroundColor: '#2B2D31',
          borderRadius: 8,
          paddingHorizontal: 12,
          paddingVertical: 10,
          marginBottom: 10,
        }}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 12 }}>
        {COLORS.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityLabel={`Cor ${option}`}
            accessibilityState={{ selected: color === option }}
            onPress={() => setColor(option)}
            style={{
              backgroundColor: option,
              width: 26,
              height: 26,
              borderRadius: 13,
              margin: 4,
              borderWidth: color === option ? 3 : 1,
              borderColor: color === option ? '#FFFFFF' : '#6D6F78',
            }}
          />
        ))}
      </View>
      <ActionButton label="Criar categoria" onPress={addCategory} />

      {categories.map((category) => (
        <View
          key={category.id}
          style={{
            marginTop: 16,
            padding: 12,
            backgroundColor: '#2B2D31',
            borderRadius: 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View
              style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: category.color }}
            />
            <TextInput
              value={draftNames[category.id] ?? category.name}
              onChangeText={(value) =>
                setDraftNames((current) => ({ ...current, [category.id]: value }))
              }
              style={{ color: '#F2F3F5', flex: 1, marginLeft: 10 }}
            />
            <ActionButton
              label="Salvar"
              onPress={() => {
                const nextName = (draftNames[category.id] ?? category.name).trim();
                if (!nextName) return;
                saveCategories((current) =>
                  current.map((item) =>
                    item.id === category.id ? { ...item, name: nextName } : item
                  )
                );
              }}
            />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
            <ActionButton
              label={category.pinned ? 'Desafixar' : 'Fixar no topo'}
              onPress={() => toggleCategory(category.id, 'pinned')}
            />
            <ActionButton
              label={category.collapsed ? 'Expandir' : 'Recolher'}
              onPress={() => toggleCategory(category.id, 'collapsed')}
            />
            <ActionButton
              label="Excluir"
              onPress={() =>
                saveCategories((current) => current.filter((item) => item.id !== category.id))
              }
            />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
            {COLORS.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityLabel={`Definir cor ${option}`}
                onPress={() =>
                  saveCategories((current) =>
                    current.map((item) =>
                      item.id === category.id ? { ...item, color: option } : item
                    )
                  )
                }
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  margin: 3,
                  backgroundColor: option,
                  borderWidth: category.color === option ? 3 : 1,
                  borderColor: category.color === option ? '#FFFFFF' : '#6D6F78',
                }}
              />
            ))}
          </View>
          <Text style={{ color: '#949BA4', fontSize: 12, marginTop: 6 }}>
            {category.channelIds.length} conversa(s)
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

function ActionButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        backgroundColor: '#404249',
        borderRadius: 7,
        paddingHorizontal: 10,
        paddingVertical: 8,
        marginRight: 6,
        marginBottom: 6,
      }}
    >
      <Text style={{ color: '#F2F3F5', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export default plugin<{ jsonStorage: Storage }>({
  jsonStorage: { load: true, default: { categories: [] } },
  start(api) {
    storage = api.jsonStorage;
    reportError = (error) => api.plugin.reportError(error);

    installDMActionMenu();
    const FlashList = api.unscoped.externals.Shopify.FlashList.FlashList;
    unpatch = api.unscoped.react.jsxRuntime.afterJSX(FlashList, (element) => {
      const props = element.props as RuntimeListProps;
      if (!Array.isArray(props.data) || !props.renderItem) return element;
      if (!looksLikeDMList(props.data, privateChannelIds())) return element;
      return <EnhancedList element={element as ReactElement<RuntimeListProps>} />;
    });

    getModules(withProps('FlashList'), (exports) => {
      const candidate = (exports as { FlashList?: unknown }).FlashList;
      if (
        (typeof candidate !== 'function' && typeof candidate !== 'object') ||
        candidate === FlashList
      )
        return;
      unpatchListHooks.push(
        api.unscoped.react.jsxRuntime.afterJSX(candidate as ElementType, (element) => {
          const props = element.props as RuntimeListProps;
          if (!Array.isArray(props.data) || !props.renderItem) return element;
          if (!looksLikeDMList(props.data, privateChannelIds())) return element;
          return <EnhancedList element={element as ReactElement<RuntimeListProps>} />;
        })
      );
    });
  },
  stop() {
    unpatch?.();
    unpatch = undefined;
    for (const cleanup of unpatchListHooks.splice(0)) cleanup();
    unpatchDMMenu?.();
    unpatchDMMenu = undefined;
  },
  SettingsComponent: Settings,
});
