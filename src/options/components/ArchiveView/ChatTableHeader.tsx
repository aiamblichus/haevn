import { Checkbox } from "../../../components/ui/checkbox";
import { Table, TableHead, TableHeader, TableRow } from "../../../components/ui/table";

/**
 * The column heads of the archive's table, over the paged list and over a similar-chats list.
 * Each width matches its cell in ChatTableRow.tsx.
 */
export const ChatTableHeader = ({
  isAllSelected,
  onSelectAll,
  titleLabel = "Title",
  dateFromXl = false,
}: {
  isAllSelected: boolean;
  onSelectAll: (checked: boolean) => void;
  titleLabel?: string;
  /** Show Last Modified from 1280px only, as a similar-chats list's rows do. */
  dateFromXl?: boolean;
}) => (
  <Table className="[table-layout:fixed]">
    <TableHeader>
      <TableRow>
        <TableHead className="w-12 flex-shrink-0 h-8 py-1 px-2">
          <Checkbox
            checked={isAllSelected}
            aria-label="Select all listed chats"
            onCheckedChange={(checked) => onSelectAll(checked === true)}
          />
        </TableHead>
        <TableHead className="hidden sm:table-cell w-32 sm:w-40 flex-shrink-0 h-8 py-1 px-2">
          Platform
        </TableHead>
        <TableHead className="h-8 py-1 px-2 min-w-0 flex-1">{titleLabel}</TableHead>
        <TableHead
          className={`w-56 flex-shrink-0 whitespace-nowrap h-8 py-1 px-2 ${dateFromXl ? "hidden xl:table-cell" : ""}`}
        >
          Last Modified
        </TableHead>
        <TableHead className="w-72 flex-shrink-0 h-8 py-1 px-2">Actions</TableHead>
      </TableRow>
    </TableHeader>
  </Table>
);
