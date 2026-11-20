import { IsEnum } from 'class-validator';
import { ChannelType } from 'src/common/enums/channel';

/** PATCH /channels/:id — сменить тип канала из админки */
export class UpdateChannelTypeDto {
  @IsEnum(ChannelType)
  type: ChannelType;
}
