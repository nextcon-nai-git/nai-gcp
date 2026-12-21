import React from "react";
import { it, expect, vi } from "vitest";
import { useForm } from "react-hook-form";
import { setupTestDom, draw, all, find, click, text } from "./ui-fixtures";
import * as M from "../components/ui/menubar";
import * as D from "../components/ui/dropdown-menu";
import * as A from "../components/ui/alert-dialog";
import { Avatar, AvatarImage, AvatarFallback } from "../components/ui/avatar";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "../components/ui/collapsible";
import { Popover, PopoverTrigger, PopoverContent } from "../components/ui/popover";
import { RadioGroup, RadioGroupItem } from "../components/ui/radio-group";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectItem,
  SelectSeparator,
} from "../components/ui/select";
import { Table, TableCaption, TableFooter, TableRow, TableCell } from "../components/ui/table";
import { CardFooter } from "../components/ui/card";
import { NextconLogo } from "../components/ui/logo";
import { Toaster } from "../components/ui/toaster";
import { ToastAction } from "../components/ui/toast";
import { Form, FormField, FormItem, FormDescription, FormControl } from "../components/ui/form";

const toast = vi.hoisted(() => ({
  id: "notice",
  title: "Documento pronto",
  description: "PGR",
  open: true,
  onOpenChange: vi.fn(),
}));
vi.mock("../hooks/use-toast", () => ({ useToast: () => ({ toasts: [toast] }) }));
setupTestDom();
it("keeps the form description associated with its input", async () => {
  function Registration() {
    const form = useForm({ defaultValues: { name: "" } });
    return (
      <Form {...form}>
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormControl>
                <input {...field} />
              </FormControl>
              <FormDescription>Razão social</FormDescription>
            </FormItem>
          )}
        />
      </Form>
    );
  }
  await draw(<Registration />);
  expect(
    document.getElementById(document.querySelector("input").getAttribute("aria-describedby"))
      .textContent
  ).toBe("Razão social");
});
it("exposes accessible confirmation and cancellation without submitting on cancel", async () => {
  const action = vi.fn();
  await draw(
    <A.AlertDialog>
      <A.AlertDialogTrigger>Excluir</A.AlertDialogTrigger>
      <A.AlertDialogContent>
        <A.AlertDialogHeader>
          <A.AlertDialogTitle>Confirma?</A.AlertDialogTitle>
          <A.AlertDialogDescription>Registro A</A.AlertDialogDescription>
        </A.AlertDialogHeader>
        <A.AlertDialogFooter>
          <A.AlertDialogCancel>Voltar</A.AlertDialogCancel>
          <A.AlertDialogAction onClick={action}>Sim</A.AlertDialogAction>
        </A.AlertDialogFooter>
      </A.AlertDialogContent>
    </A.AlertDialog>
  );
  await click("Excluir");
  expect(all('[role="alertdialog"]')).toHaveLength(1);
  await click("Voltar");
  expect(action).not.toHaveBeenCalled();
  await click("Excluir");
  await click("Sim");
  expect(action).toHaveBeenCalledTimes(1);
});
it("exposes toast content and runs its explicit action", async () => {
  const show = vi.fn();
  toast.action = (
    <ToastAction altText="Exibir" onClick={show}>
      Exibir
    </ToastAction>
  );
  await draw(<Toaster />);
  expect(text()).toContain("Documento pronto");
  expect(text()).toContain("PGR");
  await click("Exibir");
  expect(show).toHaveBeenCalledTimes(1);
  expect(toast.onOpenChange).toHaveBeenCalledWith(false);
});
it("renders a branded summary with avatar fallback and expandable detail", async () => {
  await draw(
    <>
      <NextconLogo />
      <Avatar>
        <AvatarImage alt="Perfil" />
        <AvatarFallback>FC</AvatarFallback>
      </Avatar>
      <Table>
        <TableCaption>Competência</TableCaption>
        <TableFooter>
          <TableRow>
            <TableCell>Saldo</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
      <CardFooter>
        <Collapsible>
          <CollapsibleTrigger>Detalhar</CollapsibleTrigger>
          <CollapsibleContent>Créditos</CollapsibleContent>
        </Collapsible>
      </CardFooter>
    </>
  );
  expect(text()).toContain("NEXTCON");
  expect(text()).toContain("FC");
  expect(document.querySelector("caption").textContent).toBe("Competência");
  expect(document.querySelector("tfoot").textContent).toBe("Saldo");
  expect(text()).not.toContain("Créditos");
  await click("Detalhar");
  expect(text()).toContain("Créditos");
});
it("opens filter options and propagates a radio selection", async () => {
  const select = vi.fn();
  await draw(
    <Popover>
      <PopoverTrigger>Filtros</PopoverTrigger>
      <PopoverContent>
        <RadioGroup defaultValue="a" onValueChange={select}>
          <RadioGroupItem value="a" />
          <RadioGroupItem value="b" />
        </RadioGroup>
      </PopoverContent>
    </Popover>
  );
  await click("Filtros");
  await click(all("[role=radio]")[1]);
  expect(select).toHaveBeenCalledWith("b");
});
it("renders category labels and separators in the unit selector", async () => {
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    await draw(
      <Select defaultOpen>
        <SelectTrigger>Unidade</SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Filiais</SelectLabel>
            <SelectItem value="a">Sul</SelectItem>
            <SelectSeparator />
          </SelectGroup>
        </SelectContent>
      </Select>
    );
    expect(text()).toContain("Filiais");
    expect(find("[role=option]", "Sul")).toBeTruthy();
  } finally {
    if (original) HTMLElement.prototype.scrollIntoView = original;
    else delete HTMLElement.prototype.scrollIntoView;
  }
});
it.each([
  ["Menubar", M],
  ["DropdownMenu", D],
])("preserves %s checked states, keyboard hints and nested actions", async (prefix, components) => {
  const {
    Root,
    Menu,
    Trigger,
    Content,
    Group,
    Label,
    CheckboxItem,
    Separator,
    RadioGroup: Options,
    RadioItem,
    Sub,
    SubTrigger,
    Portal,
    SubContent,
    Item,
    Shortcut,
  } = Object.fromEntries(
    Object.entries(components).map(([key, c]) => [key.slice(prefix.length) || "Root", c])
  );
  const listing = (
    <>
      <Trigger>Opções</Trigger>
      <Content>
        <Group>
          <Label inset>Status</Label>
          <CheckboxItem checked>Mostrar</CheckboxItem>
          <Separator />
          <Options value="all">
            <RadioItem value="all">Todos</RadioItem>
          </Options>
        </Group>
        <Sub open>
          <SubTrigger inset>Mais</SubTrigger>
          <Portal forceMount>
            <SubContent forceMount>
              <Item inset>
                Exportar<Shortcut>F2</Shortcut>
              </Item>
            </SubContent>
          </Portal>
        </Sub>
      </Content>
    </>
  );
  await draw(
    Menu ? (
      <Root defaultValue="choices">
        <Menu value="choices">{listing}</Menu>
      </Root>
    ) : (
      <Root defaultOpen>{listing}</Root>
    )
  );
  expect(find("[role=menuitemcheckbox]", "Mostrar").getAttribute("aria-checked")).toBe("true");
  expect(find("[role=menuitemradio]", "Todos").getAttribute("aria-checked")).toBe("true");
  expect(text()).toContain("ExportarF2");
});
it("explains when a description is outside the field instead of binding it to an undefined name", async () => {
  function MissingField() {
    const form = useForm();
    return (
      <Form {...form}>
        <FormItem>
          <FormDescription>Observação</FormDescription>
        </FormItem>
      </Form>
    );
  }
  await expect(async () => {
    await draw(<MissingField />);
  }).rejects.toThrow("useFormField should be used within <FormField>");
});
